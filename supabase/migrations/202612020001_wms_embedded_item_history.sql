create function public.wms_embedded_item_history(p_shk text)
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
        with opp_history as (
            select h.task_id, h.created_at, h.event_type, h.payload->>'verdict' as verdict
            from public.wms_shk_history h
            left join public.wms_tasks t on t.id = h.task_id
            where h.shk = p_shk and not coalesce(t.is_deleted, false)
            union
            select h.task_id, h.created_at, h.event_type, h.payload->>'verdict'
            from public.wms_tasks t
            join public.wms_task_history h on h.task_id = t.id
            where t.source_shk_ids @> array[p_shk] and cardinality(t.source_shk_ids) = 1
              and not t.is_deleted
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
                   end as label
            from opp_history h join labels l using (event_type)
            union all
            select (entry->>'at')::timestamptz, 'КО · ' || (entry->>'label')
            from public.wms_mobile_separation_requests r
            join public.wms_ko_request_reviews v on v.request_id = r.id
            cross join lateral jsonb_array_elements(v.history) entry
            where r.shk = p_shk and entry->>'at' is not null
              and entry->>'label' in ('ШК получен', 'Нет разделения', 'Вина исполнителя', 'Отправлен запрос',
                                      'Требуется перенос', 'Отправлено на пересчет', 'Заявка переоткрыта',
                                      'Заявка переоткрыта автоматически')
        )
        select coalesce(jsonb_agg(to_jsonb(page) order by page.at desc, page.label), '[]'::jsonb)
        from (
            select distinct at, label from timeline order by at desc, label limit 100
        ) page
    );
end;
$$;

revoke all on function public.wms_embedded_item_history(text) from public, anon;
grant execute on function public.wms_embedded_item_history(text) to authenticated;
