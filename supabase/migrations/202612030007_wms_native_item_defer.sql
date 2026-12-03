begin;

-- Keep a per-SKU deferral in that SKU's timeline, even for a mixed container.
create or replace function public.wms_fanout_shk_history()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
    target_shk text := case when new.event_type = 'task_deferred' then nullif(new.payload->>'shk', '') end;
begin
    insert into public.wms_shk_history (shk, task_id, event_type, actor_employee_id, actor_name, payload, created_at)
    select wi.shk, new.task_id, new.event_type, new.actor_employee_id, new.actor_name, new.payload, new.created_at
    from public.wms_task_items wi
    where wi.task_id = new.task_id and (target_shk is null or wi.shk = target_shk);
    return new;
end;
$$;

create or replace function public.wms_defer_native_item_task(
    p_task_id uuid, p_shk text, p_kind text, p_reason text,
    p_reopen_after timestamptz, p_expected_updated_at timestamptz
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
    actor_id text;
    actor_name text;
    task public.wms_tasks%rowtype;
    task_label text;
    lock_owner text;
    lock_until text;
    reason text := nullif(btrim(p_reason), '');
    saved_at timestamptz := statement_timestamp();
begin
    select u.id, u.fio into actor_id, actor_name
    from public.users u
    where u.auth_uid = auth.uid() and 'wms_ext_tasks' = any(u.accesses);
    if actor_id is null then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;
    if reason is null or p_reopen_after is null or not isfinite(p_reopen_after)
       or p_reopen_after <= saved_at or p_kind is null or p_kind not in ('task', 'item') then
        raise exception 'Укажите причину и будущую дату переоткрытия.' using errcode = '22023';
    end if;

    select t.* into task from public.wms_tasks t
    where t.id = p_task_id and not t.is_deleted and t.task_status <> 'Завершено'
    for no key update;
    if not found then
        raise exception 'Задача изменилась. Откройте её снова.';
    end if;
    select v.label into task_label
    from public.wms_native_item_verdict_targets(p_shk) v
    where v.task_id = p_task_id and v.kind = p_kind;
    if not found then
        raise exception 'Задача изменилась. Откройте её снова.';
    end if;

    lock_owner := nullif(task.source_payload#>>'{wms_flow,claimed_by_id}', '');
    lock_until := task.source_payload#>>'{wms_flow,lock_until}';
    if lock_owner <> actor_id
       and (case when pg_catalog.pg_input_is_valid(lock_until, 'timestamptz')
                 then lock_until::timestamptz > saved_at else false end) then
        raise exception 'Задачу разбирает другой сотрудник.';
    end if;
    if concat_ws(' ', task.source_module, task.upload_type, task_label, task.tags::text) ~* '(предсписок|prespisok)'
       or (p_kind = 'item' and task_label = 'Чистые списания') then
        raise exception 'Для этой задачи ручное отложение недоступно.';
    end if;

    if p_kind = 'item' then
        update public.wms_task_items i
        set task_status = 'Отложено', reopen_after = p_reopen_after,
            completed_at = null, updated_at = saved_at
        where i.task_id = p_task_id and i.shk = p_shk
          and i.updated_at is not distinct from p_expected_updated_at
          and i.task_status <> 'Завершено'
          and not (i.task_status = 'Отложено' and coalesce(i.reopen_after > saved_at, false));
    else
        update public.wms_tasks t
        set task_status = 'Отложено', reopen_after = p_reopen_after,
            completed_at = null, updated_at = saved_at,
            source_payload = t.source_payload || jsonb_build_object('wms_review',
                (case when jsonb_typeof(t.source_payload->'wms_review') = 'object'
                      then t.source_payload->'wms_review' else '{}'::jsonb end)
                || jsonb_build_object(
                    'defer_reason', reason, 'deferred_by_id', actor_id, 'deferred_by_name', actor_name,
                    'deferred_at', saved_at, 'reopen_after', p_reopen_after
                ))
        where t.id = p_task_id and t.updated_at is not distinct from p_expected_updated_at
          and not (t.task_status = 'Отложено' and coalesce(t.reopen_after > saved_at, false));
    end if;
    if not found then
        raise exception 'Задача изменилась. Откройте её снова.';
    end if;

    insert into public.wms_task_history (task_id, event_type, actor_employee_id, actor_name, payload)
    values (p_task_id, 'task_deferred', actor_id, actor_name, jsonb_build_object(
        'title', task.title, 'comment', reason, 'reopen_after', p_reopen_after, 'shk', p_shk
    ));
end;
$$;

revoke all on function public.wms_defer_native_item_task(uuid, text, text, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.wms_defer_native_item_task(uuid, text, text, text, timestamptz, timestamptz) to authenticated;

commit;
