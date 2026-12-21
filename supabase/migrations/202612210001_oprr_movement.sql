create table public.wms_oprr_movement_days (
    movement_date date primary key,
    operations jsonb not null check (jsonb_typeof(operations) = 'array'),
    operation_count integer generated always as (jsonb_array_length(operations)) stored,
    synced_at timestamptz not null
);

alter table public.wms_oprr_movement_days enable row level security;
revoke all on public.wms_oprr_movement_days from public, anon, authenticated;
grant select on public.wms_oprr_movement_days to authenticated;

create policy wms_oprr_movement_read on public.wms_oprr_movement_days
    for select to authenticated
    using (
        movement_date between (now() at time zone 'Europe/Moscow')::date - 29
                          and (now() at time zone 'Europe/Moscow')::date
        and exists (
            select 1 from public.users as u
            where u.auth_uid = (select auth.uid())
              and u.accesses @> array['mobile_app', 'mobile_oprr']
        )
    );

-- A full snapshot also propagates corrections and rows removed from the sheet.
-- Empty days are recorded explicitly so they differ from days not yet synced.
create function public.wms_replace_oprr_movement(p_source_read_at timestamptz, p_rows jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
    snapshot_day date := (p_source_read_at at time zone 'Europe/Moscow')::date;
begin
    if p_source_read_at is null or p_source_read_at < now() - interval '1 day'
        or p_source_read_at > now() + interval '5 minutes'
        or jsonb_typeof(p_rows) is distinct from 'array' then
        raise exception 'Invalid OPRR movement snapshot';
    end if;

    insert into public.wms_oprr_movement_days as old (movement_date, operations, synced_at)
    select snapshot_day - dates.age, coalesce(records.operations, '[]'::jsonb), p_source_read_at
    from generate_series(0, 29) as dates(age)
    left join (
        select (entry.value->>'movement_date')::date as movement_date,
               jsonb_agg(entry.value - 'movement_date' order by entry.position) as operations
        from jsonb_array_elements(p_rows) with ordinality as entry(value, position)
        group by (entry.value->>'movement_date')::date
    ) as records on records.movement_date = snapshot_day - dates.age
    order by dates.age
    on conflict (movement_date) do update
    set operations = excluded.operations, synced_at = excluded.synced_at
    where old.synced_at < excluded.synced_at;
end;
$$;

grant select, insert, update on public.wms_oprr_movement_days to service_role;
revoke all on function public.wms_replace_oprr_movement(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.wms_replace_oprr_movement(timestamptz, jsonb) to service_role;
