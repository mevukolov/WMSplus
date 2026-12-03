create function public.wms_embedded_item_task_status(p_shk text)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if not exists (
        select 1 from public.users u
        where u.auth_uid = auth.uid() and 'opp_tasks' = any(u.accesses)
    ) then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;
    if p_shk is null or p_shk !~ '^[0-9]{6,32}$' then
        raise exception 'Некорректный ШК.' using errcode = '22023';
    end if;

    return (
        with states as (
            select coalesce(i.task_status, t.task_status) as status,
                   case when i.task_status is null then t.reopen_after else i.reopen_after end as reopen_after
            from public.wms_task_items i
            join public.wms_tasks t on t.id = i.task_id
            where i.shk = p_shk and not t.is_deleted
            union all
            select t.task_status, t.reopen_after
            from public.wms_tasks t
            where t.source_shk_ids @> array[p_shk] and not t.is_deleted
              and not exists (select 1 from public.wms_task_items i where i.task_id = t.id and i.shk = p_shk)
            union all
            select case
                       when r.status in ('Отклонено', 'Завершено', 'Отправлено на снятие') then 'Завершено'
                       when r.status = 'ШК получен' and v.reopen_after > now() then 'Отложено'
                       else 'Не начато'
                   end, v.reopen_after
            from public.wms_mobile_separation_requests r
            left join public.wms_ko_request_reviews v on v.request_id = r.id
            where r.shk = p_shk
        ),
        priorities as (
            select case
                       when status = 'Завершено' then 1
                       when status = 'Отложено' and (reopen_after is null or reopen_after > now()) then 2
                       else 3
                   end as priority
            from states
        )
        select case max(priority)
                   when 3 then 'active'
                   when 2 then 'deferred'
                   when 1 then 'completed'
                   else 'none'
               end
        from priorities
    );
end;
$$;

revoke all on function public.wms_embedded_item_task_status(text) from public, anon;
grant execute on function public.wms_embedded_item_task_status(text) to authenticated;
