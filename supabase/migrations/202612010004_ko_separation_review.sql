alter table public.wms_mobile_separation_requests
    add column shk text check (shk ~ '^[0-9]{1,32}$'),
    add column review_comment text,
    alter column status set default 'Новая',
    drop constraint wms_mobile_separation_requests_status_check,
    add constraint wms_mobile_separation_requests_status_check check (
        status in ('Новая', 'Новое', 'В работе', 'ШК получен', 'Требуется перенос',
                   'Завершено', 'Отклонено', 'Отправлено на снятие')
    );

alter policy wms_mobile_separation_requests_create_own
    on public.wms_mobile_separation_requests
    with check (auth_uid = auth.uid() and status in ('Новая', 'Новое')
                and shk is null and review_comment is null);

revoke update, delete, truncate on public.wms_mobile_separation_requests from public, anon, authenticated;

create table public.wms_ko_request_reviews (
    request_id uuid primary key references public.wms_mobile_separation_requests(id) on delete cascade,
    verdict text,
    reopen_after timestamptz,
    reopened_at timestamptz,
    history jsonb not null default '[]'::jsonb
);

alter table public.wms_ko_request_reviews enable row level security;
revoke all on public.wms_ko_request_reviews from public, anon, authenticated;

create function public.wms_ko_actor_employee_id()
returns text
language sql stable security definer
set search_path = ''
as $$
    select u.id::text
    from public.users u
    where u.auth_uid = auth.uid() and 'opp_tasks' = any(u.accesses)
$$;

create function public.wms_ko_review_queue()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if public.wms_ko_actor_employee_id() is null then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;

    return (
        select coalesce(jsonb_agg(to_jsonb(queue) order by queue.created_at), '[]'::jsonb)
        from (
            select r.id, r.executor_employee_id, r.separation_date, r.writeoff_amount, r.status,
                   r.shk, r.created_at, v.verdict, v.reopen_after, v.reopened_at
            from public.wms_mobile_separation_requests r
            left join public.wms_ko_request_reviews v on v.request_id = r.id
            where r.status in ('Новая', 'Новое', 'В работе', 'ШК получен', 'Требуется перенос')
        ) queue
    );
end;
$$;

create function public.wms_ko_review_detail(p_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
    v_actor text := public.wms_ko_actor_employee_id();
begin
    if v_actor is null then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;

    return (
        select jsonb_build_object(
            'id', r.id, 'requester_employee_id', r.requester_employee_id, 'requester_full_name', r.requester_full_name,
            'executor_employee_id', r.executor_employee_id, 'separation_date', r.separation_date,
            'writeoff_amount', r.writeoff_amount, 'status', r.status, 'shk', r.shk, 'review_comment', r.review_comment,
            'created_at', r.created_at, 'updated_at', r.updated_at, 'verdict', v.verdict,
            'reopen_after', v.reopen_after, 'reopened_at', v.reopened_at,
            'history', coalesce(v.history, '[]'::jsonb), 'can_send_recount', v_actor = '1034305'
        )
        from public.wms_mobile_separation_requests r
        left join public.wms_ko_request_reviews v on v.request_id = r.id
        where r.id = p_id
    );
end;
$$;

create function public.wms_ko_review_apply(
    p_id uuid, p_expected_updated_at timestamptz, p_action text, p_fields jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
    v_actor text := public.wms_ko_actor_employee_id();
    v_request public.wms_mobile_separation_requests%rowtype;
    v_review public.wms_ko_request_reviews%rowtype;
    v_now timestamptz;
    v_status text;
    v_shk text;
    v_comment text := nullif(regexp_replace(p_fields->>'comment', '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    v_url text := nullif(btrim(p_fields->>'url'), '');
    v_liable text := nullif(btrim(p_fields->>'liable_employee_id'), '');
    v_public_comment text;
    v_event jsonb;
begin
    if v_actor is null then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;

    select * into v_request from public.wms_mobile_separation_requests
    where id = p_id for update;
    if not found then
        raise exception 'Заявка не найдена.';
    end if;
    if v_request.updated_at is distinct from p_expected_updated_at then
        raise exception 'Заявка уже изменилась. Откройте её заново.' using errcode = '40001';
    end if;

    select * into v_review from public.wms_ko_request_reviews where request_id = p_id;
    v_now := clock_timestamp();
    v_status := v_request.status;
    v_shk := v_request.shk;
    v_public_comment := v_request.review_comment;
    v_review.history := coalesce(v_review.history, '[]'::jsonb);

    if p_action = 'set_shk' and v_status in ('Новая', 'Новое', 'В работе') and v_shk is null then
        v_shk := coalesce(btrim(p_fields->>'shk'), '');
        if v_shk !~ '^[0-9]{1,32}$' then
            raise exception 'Укажите ШК цифрами.';
        end if;
        v_status := 'ШК получен';
        v_event := jsonb_build_object('label', 'ШК получен', 'shk', v_shk);
    elsif p_action = 'recount_sent' and v_status = 'Требуется перенос' then
        if v_actor <> '1034305' then
            raise exception 'Отправить на пересчёт может только сотрудник 1034305.' using errcode = '42501';
        end if;
        v_status := 'Отправлено на снятие';
        v_event := jsonb_build_object('label', 'Отправлено на пересчет');
    elsif p_action = 'reopen' and v_status = 'ШК получен' and v_review.reopen_after > v_now then
        v_review.reopen_after := null;
        v_review.reopened_at := v_now;
        v_review.verdict := null;
        v_event := jsonb_build_object('label', 'Заявка переоткрыта');
    elsif p_action in ('reject', 'send_request', 'request_transfer') and v_status = 'ШК получен'
          and v_shk is not null and (v_review.reopen_after is null or v_review.reopen_after <= v_now) then
        if v_review.reopen_after is not null then
            v_review.history := v_review.history || jsonb_build_array(jsonb_build_object(
                'label', 'Заявка переоткрыта автоматически', 'at', v_review.reopen_after
            ));
        end if;
        v_review.reopen_after := null;
        v_review.reopened_at := null;
        if p_action = 'reject' then
            if v_comment is null then
                raise exception 'Укажите, в чём ошибка исполнителя.';
            end if;
            v_status := 'Отклонено';
            v_public_comment := v_comment;
            v_review.verdict := 'Вина исполнителя';
            v_event := jsonb_build_object('label', v_review.verdict, 'comment', v_comment);
        else
            if v_url is null or v_url !~* '^https?://[[:alnum:]][^[:space:][:cntrl:]]*$' then
                raise exception 'Укажите ссылку, начинающуюся с http:// или https://.';
            end if;
            if p_action = 'send_request' then
                v_review.verdict := 'Отправлен запрос';
                v_review.reopen_after := v_now + interval '48 hours';
                v_event := jsonb_build_object('label', v_review.verdict, 'url', v_url,
                    'comment', v_comment, 'reopen_after', v_review.reopen_after);
            else
                if v_comment is null or v_liable is null or v_liable !~ '^[0-9]{1,32}$' then
                    raise exception 'Укажите комментарий и числовой ID виновного.';
                end if;
                v_status := 'Требуется перенос';
                v_review.verdict := v_status;
                v_event := jsonb_build_object('label', v_status, 'url', v_url,
                    'comment', v_comment, 'liable_employee_id', v_liable);
            end if;
        end if;
    else
        raise exception 'Действие недоступно для текущего статуса заявки.';
    end if;

    update public.wms_mobile_separation_requests
    set status = v_status, shk = v_shk, review_comment = v_public_comment, updated_at = v_now
    where id = p_id;

    insert into public.wms_ko_request_reviews (request_id, verdict, reopen_after, reopened_at, history)
    values (p_id, v_review.verdict, v_review.reopen_after, v_review.reopened_at,
            v_review.history || jsonb_build_array(v_event || jsonb_build_object('at', v_now, 'employee_id', v_actor)))
    on conflict (request_id) do update
    set verdict = excluded.verdict, reopen_after = excluded.reopen_after, reopened_at = excluded.reopened_at,
        history = excluded.history;

    return public.wms_ko_review_detail(p_id);
end;
$$;

revoke all on function public.wms_ko_actor_employee_id() from public, anon, authenticated;
revoke all on function public.wms_ko_review_queue(),
    public.wms_ko_review_detail(uuid), public.wms_ko_review_apply(uuid, timestamptz, text, jsonb) from public, anon;
grant execute on function public.wms_ko_review_queue(),
    public.wms_ko_review_detail(uuid), public.wms_ko_review_apply(uuid, timestamptz, text, jsonb) to authenticated;
