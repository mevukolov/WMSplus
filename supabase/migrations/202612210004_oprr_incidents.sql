create function public.wms_oprr_incidents(p_minutes integer)
returns table (
    starts_at timestamp, last_arrival_at timestamp, window_ends_at timestamp,
    threshold_at timestamp, vehicle_count integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    minimum integer := case p_minutes when 60 then 5 when 90 then 7 when 120 then 8 end;
    arrivals timestamp[];
    first_position integer := 1;
    next_position integer := 1;
    arrival_total integer;
begin
    if minimum is null then raise exception 'Unsupported incident window'; end if;

    select array_agg(d.movement_date::timestamp + seconds.value * interval '1 second'
                     order by d.movement_date, seconds.value)
    into arrivals
    from public.wms_oprr_arrival_analytics() as d
    cross join lateral unnest(d.arrival_seconds) as seconds(value);
    arrival_total := coalesce(cardinality(arrivals), 0);

    while first_position <= arrival_total loop
        starts_at := arrivals[first_position];
        window_ends_at := starts_at + p_minutes * interval '1 minute';
        while next_position <= arrival_total and arrivals[next_position] <= window_ends_at loop
            next_position := next_position + 1;
        end loop;

        vehicle_count := next_position - first_position;
        if vehicle_count >= minimum then
            last_arrival_at := arrivals[next_position - 1];
            threshold_at := arrivals[first_position + minimum - 1];
            return next;
            -- Each arrival belongs to at most one incident for this window.
            first_position := next_position;
        else
            first_position := first_position + 1;
        end if;
    end loop;
end;
$$;

revoke all on function public.wms_oprr_incidents(integer) from public, anon, authenticated;
grant execute on function public.wms_oprr_incidents(integer) to authenticated;

create table public.wms_oprr_incident_preferences (
    auth_uid uuid primary key references auth.users(id) on delete cascade,
    enabled_at timestamptz not null default now()
);
alter table public.wms_oprr_incident_preferences enable row level security;
revoke all on public.wms_oprr_incident_preferences from public, anon, authenticated;
grant select on public.wms_oprr_incident_preferences to authenticated, service_role;
create policy wms_oprr_preferences_read_own on public.wms_oprr_incident_preferences
    for select to authenticated using (auth_uid = (select auth.uid()));

create function public.wms_set_oprr_incident_preference(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller uuid := auth.uid();
begin
    if p_enabled is null then raise exception 'Invalid notification preference'; end if;
    if not exists (
        select 1 from public.users as u
        where u.auth_uid = caller and u.accesses @> array['mobile_app', 'mobile_oprr']
    ) then
        raise insufficient_privilege using message = 'OPRR access required';
    end if;
    if p_enabled then
        insert into public.wms_oprr_incident_preferences (auth_uid)
        values (caller) on conflict (auth_uid) do nothing;
    else
        delete from public.wms_oprr_incident_preferences where auth_uid = caller;
    end if;
end;
$$;
revoke all on function public.wms_set_oprr_incident_preference(boolean) from public, anon, authenticated;
grant execute on function public.wms_set_oprr_incident_preference(boolean) to authenticated;

create table public.wms_oprr_incident_alerts (
    id uuid primary key default gen_random_uuid(),
    starts_at timestamp not null,
    threshold_at timestamp not null,
    created_at timestamptz not null default now()
);
create index wms_oprr_incident_alerts_threshold_idx on public.wms_oprr_incident_alerts (threshold_at);
alter table public.wms_oprr_incident_alerts enable row level security;
revoke all on public.wms_oprr_incident_alerts from public, anon, authenticated;

alter table public.wms_mobile_notifications
    alter column violation_id drop not null,
    add column oprr_incident_id uuid references public.wms_oprr_incident_alerts(id) on delete cascade,
    add constraint wms_mobile_notifications_one_source
        check ((violation_id is not null) <> (oprr_incident_id is not null)) not valid,
    add constraint wms_mobile_notifications_oprr_recipient unique (oprr_incident_id, auth_uid);

create function public.wms_queue_oprr_incident_notifications(p_source_read_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    candidate record;
    incident_id uuid;
    dispatch_id uuid;
    notifier_secret text;
    source_time timestamp := p_source_read_at at time zone 'Europe/Moscow';
begin
    if p_source_read_at is null
       or not exists (select 1 from public.wms_oprr_incident_preferences)
       or p_source_read_at is distinct from (select max(d.synced_at) from public.wms_oprr_movement_days as d)
       or p_source_read_at < now() - interval '45 minutes' then
        return;
    end if;

    -- Serialize overlap checks if two source snapshots finish near each other.
    perform pg_advisory_xact_lock(281023, 42);
    for candidate in
        select w.minutes, i.*
        from (values (60), (90), (120)) as w(minutes)
        cross join lateral public.wms_oprr_incidents(w.minutes) as i
        where i.threshold_at between source_time - interval '45 minutes' and source_time
        order by i.threshold_at, w.minutes, i.starts_at
    loop
        -- One push/inbox item even when several window lengths qualify.
        if exists (
            select 1 from public.wms_oprr_incident_alerts as a
            where a.starts_at <= candidate.threshold_at and a.threshold_at >= candidate.starts_at
        ) or not exists (
            select 1 from public.wms_oprr_incident_preferences as p
            join public.users as u using (auth_uid)
            where p.enabled_at <= (candidate.threshold_at at time zone 'Europe/Moscow')
              and u.accesses @> array['mobile_app', 'mobile_oprr']
        ) then
            continue;
        end if;

        insert into public.wms_oprr_incident_alerts (starts_at, threshold_at)
        values (candidate.starts_at, candidate.threshold_at) returning id into incident_id;

        insert into public.wms_mobile_notifications (auth_uid, oprr_incident_id, employee_id, title, body)
        select p.auth_uid, incident_id, '', 'Инцидент ОПРР',
               'Массовое прибытие: ' || case candidate.minutes when 60 then '5' when 90 then '7' else '8' end
               || ' ТС с ' || to_char(candidate.starts_at, 'DD.MM HH24:MI')
               || ' по ' || to_char(candidate.threshold_at, 'DD.MM HH24:MI') || ' МСК.'
        from public.wms_oprr_incident_preferences as p
        join public.users as u using (auth_uid)
        where p.enabled_at <= (candidate.threshold_at at time zone 'Europe/Moscow')
          and u.accesses @> array['mobile_app', 'mobile_oprr'];
    end loop;

    select decrypted_secret into notifier_secret from vault.decrypted_secrets
    where name = 'mobile_violation_notifier_secret' limit 1;
    if notifier_secret is null then return; end if;

    -- Retry undelivered pushes on later source syncs while the alert is fresh.
    for dispatch_id in
        select a.id from public.wms_oprr_incident_alerts as a
        where a.created_at >= now() - interval '1 hour' and exists (
            select 1 from public.wms_mobile_notifications as n
            join public.wms_oprr_incident_preferences as p using (auth_uid)
            join public.wms_web_push_subscriptions as s using (auth_uid)
            where n.oprr_incident_id = a.id and n.pushed_at is null
        )
    loop
        perform net.http_post(
            url := 'https://bgphllmzmlwurfnbagho.supabase.co/functions/v1/mobile-violation-notifier',
            headers := jsonb_build_object('Content-Type', 'application/json',
                                          'x-mobile-notifier-secret', notifier_secret),
            body := jsonb_build_object('oprr_incident_id', dispatch_id)
        );
    end loop;
end;
$$;
revoke all on function public.wms_queue_oprr_incident_notifications(timestamptz) from public, anon, authenticated;
grant execute on function public.wms_queue_oprr_incident_notifications(timestamptz) to service_role;
