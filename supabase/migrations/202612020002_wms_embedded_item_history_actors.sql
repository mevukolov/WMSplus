create or replace function public.wms_embedded_item_history(p_shk text)
returns jsonb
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
        with opp_sources as (
            select h.task_id, h.created_at, h.event_type, h.payload->>'verdict' as verdict,
                   h.actor_employee_id, h.actor_name
            from public.wms_shk_history h
            left join public.wms_tasks t on t.id = h.task_id
            where h.shk = p_shk and not coalesce(t.is_deleted, false)
            union all
            select h.task_id, h.created_at, h.event_type, h.payload->>'verdict',
                   h.actor_employee_id, h.actor_name
            from public.wms_tasks t
            join public.wms_task_history h on h.task_id = t.id
            where t.source_shk_ids @> array[p_shk] and cardinality(t.source_shk_ids) = 1
              and not t.is_deleted
        ),
        opp_history as (
            select distinct on (task_id, created_at, event_type, verdict)
                   created_at, event_type, verdict, nullif(btrim(actor_employee_id), '') as actor_id,
                   nullif(btrim(actor_name), '') as actor_name
            from opp_sources
            order by task_id, created_at, event_type, verdict,
                     (nullif(btrim(actor_employee_id), '') is not null) desc,
                     (nullif(btrim(actor_name), '') is not null) desc,
                     actor_employee_id, actor_name
        ),
        labels(event_type, label) as (
            values ('task_created', 'Создана задача ОПП'),
                   ('task_completed', 'Задача ОПП завершена'),
                   ('task_deferred', 'Задача ОПП отложена'),
                   ('task_reopened', 'Задача ОПП переоткрыта'),
                   ('task_auto_reopened', 'Задача ОПП переоткрыта автоматически'),
                   ('task_system_closed', 'Задача ОПП закрыта автоматически'),
                   ('task_no_shk_found', 'Найден товар без ШК'),
                   ('task_prespisok_uploaded', 'ШК добавлен в предсписок'),
                   ('task_prespisok_second_line', 'Решение предсписка')
        ),
        timeline as (
            select h.created_at as at,
                   case
                       when h.event_type in ('task_completed', 'task_deferred', 'task_prespisok_second_line')
                        and h.verdict in ('Найден/Релиз/Списан', 'Отправлен на релиз', 'Отправлен на списание ревизией',
                                          'Отправлен запрос', 'Нет на МХ/Не найден', 'Аннулирование после списания',
                                          'Исключён из автосписания', 'Отправлен на аннулирование')
                       then l.label || ' · ' || h.verdict
                       else l.label
                   end as label,
                   case
                       when h.event_type not in ('task_auto_reopened', 'task_system_closed')
                        and h.actor_id ~ '^[0-9]{1,32}$' then h.actor_id
                   end as actor_id,
                   case
                       when h.event_type in ('task_auto_reopened', 'task_system_closed') then 'Система'
                       when h.actor_name !~ '^[0-9]+$' then left(h.actor_name, 160)
                       when h.actor_id is null and h.event_type in ('task_created', 'task_prespisok_uploaded') then 'Система'
                   end as actor_name
            from opp_history h join labels l using (event_type)
            union all
            select (entry->>'at')::timestamptz, 'КО · ' || (entry->>'label'),
                   case when entry->>'employee_id' ~ '^[0-9]{1,32}$' then entry->>'employee_id' end,
                   case when entry->>'label' = 'Заявка переоткрыта автоматически' then 'Система' end
            from public.wms_mobile_separation_requests r
            join public.wms_ko_request_reviews v on v.request_id = r.id
            cross join lateral jsonb_array_elements(v.history) entry
            where r.shk = p_shk and entry->>'at' is not null
              and entry->>'label' in ('ШК получен', 'Нет разделения', 'Вина исполнителя', 'Отправлен запрос',
                                      'Требуется перенос', 'Отправлено на пересчет', 'Заявка переоткрыта',
                                      'Заявка переоткрыта автоматически')
        )
        select coalesce(jsonb_agg(jsonb_build_object(
            'at', page.at, 'label', page.label, 'actor_id', page.actor_id,
            'actor_name', coalesce(page.actor_name, left(nullif(btrim(u.fio), ''), 160))
        ) order by page.at desc, page.label, page.actor_id), '[]'::jsonb)
        from (
            select distinct at, label, actor_id, actor_name from timeline
            order by at desc, label, actor_id, actor_name limit 100
        ) page
        left join public.users u on u.id::text = page.actor_id
    );
end;
$$;

revoke all on function public.wms_embedded_item_history(text) from public, anon;
grant execute on function public.wms_embedded_item_history(text) to authenticated;
