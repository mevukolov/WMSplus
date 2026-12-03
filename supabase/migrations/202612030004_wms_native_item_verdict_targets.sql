create or replace function public.wms_native_item_verdict_targets(p_shk text)
returns table (task_id uuid, kind text, label text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if not public.wms_has_extension_access('wms_ext_tasks') then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;
    if p_shk is null or p_shk !~ '^[0-9]{6,32}$' then
        raise exception 'Некорректный ШК.' using errcode = '22023';
    end if;

    return query
    select t.id,
           case when t.source_shk_ids = array[p_shk] and coalesce(t.source_tare_id, '') in ('', '0')
                     and i.task_type is not distinct from t.task_type and i.task_status is not distinct from t.task_status
                then 'task' else 'item' end,
           coalesce(nullif(i.task_type, ''), t.task_type, 'Задача ОПП')
    from public.wms_task_items i
    join public.wms_tasks t on t.id = i.task_id
    where i.shk = p_shk and not t.is_deleted
      and i.task_status <> 'Завершено'
      and not (i.task_status = 'Отложено' and coalesce(i.reopen_after > now(), false))
    union all
    select t.id, 'task', coalesce(nullif(t.task_type, ''), 'Задача ОПП')
    from public.wms_tasks t
    where t.source_shk_ids @> array[p_shk] and t.source_shk_ids = array[p_shk]
      and coalesce(t.source_tare_id, '') in ('', '0') and not t.is_deleted
      and t.task_status <> 'Завершено'
      and not (t.task_status = 'Отложено' and coalesce(t.reopen_after > now(), false))
      and not exists (select 1 from public.wms_task_items i where i.task_id = t.id and i.shk = p_shk)
    union all
    select r.id, 'ko', 'КО'
    from public.wms_mobile_separation_requests r
    left join public.wms_ko_request_reviews v on v.request_id = r.id
    where r.shk = p_shk
      and ((r.status = 'ШК получен' and (v.reopen_after is null or v.reopen_after <= now()))
           or (r.status = 'Требуется перенос' and public.wms_ko_actor_employee_id() = '1034305'))
    order by 3, 1;
end;
$$;

revoke all on function public.wms_native_item_verdict_targets(text) from public, anon;
grant execute on function public.wms_native_item_verdict_targets(text) to authenticated;
