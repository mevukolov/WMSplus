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
                   h.actor_employee_id, h.actor_name, h.payload->>'comment' as comment,
                   h.payload->>'extra_value' as request_detail,
                   coalesce(nullif(h.payload->>'wh_id', ''), nullif(t.source_payload->>'wh_id', ''), '50144199') as wh_id
            from public.wms_shk_history h
            left join public.wms_tasks t on t.id = h.task_id
            where h.shk = p_shk and not coalesce(t.is_deleted, false)
            union all
            select h.task_id, h.created_at, h.event_type, h.payload->>'verdict',
                   h.actor_employee_id, h.actor_name, h.payload->>'comment',
                   h.payload->>'extra_value',
                   coalesce(nullif(h.payload->>'wh_id', ''), nullif(t.source_payload->>'wh_id', ''), '50144199')
            from public.wms_tasks t
            join public.wms_task_history h on h.task_id = t.id
            where t.source_shk_ids @> array[p_shk] and cardinality(t.source_shk_ids) = 1
              and not t.is_deleted
        ),
        opp_history as (
            select distinct on (task_id, created_at, event_type, verdict)
                   created_at, event_type, verdict, nullif(btrim(actor_employee_id), '') as actor_id,
                   nullif(btrim(actor_name), '') as actor_name, left(nullif(btrim(comment), ''), 2000) as comment, wh_id,
                   case when verdict = 'Отправлен запрос' then left(nullif(btrim(request_detail), ''), 2000) end as request_detail
            from opp_sources
            order by task_id, created_at, event_type, verdict,
                     (nullif(btrim(actor_employee_id), '') is not null) desc,
                     (nullif(btrim(actor_name), '') is not null) desc,
                     (verdict = 'Отправлен запрос' and nullif(btrim(request_detail), '') is not null) desc nulls last,
                     (nullif(btrim(comment), '') is not null) desc, actor_employee_id, actor_name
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
                   end as actor_name, h.comment, h.wh_id, h.request_detail,
                   null::text as incident_type, null::text as other_shk, null::text as media, null::text as media2
            from opp_history h join labels l using (event_type)
            union all
            select (entry->>'at')::timestamptz, 'КО · ' || (entry->>'label'),
                   case when entry->>'employee_id' ~ '^[0-9]{1,32}$' then entry->>'employee_id' end,
                   case when entry->>'label' = 'Заявка переоткрыта автоматически' then 'Система' end,
                   left(nullif(btrim(entry->>'comment'), ''), 2000), '50144199',
                   case when entry->>'label' = 'Отправлен запрос' then left(nullif(btrim(entry->>'url'), ''), 2000) end,
                   null, null, null, null
            from public.wms_mobile_separation_requests r
            join public.wms_ko_request_reviews v on v.request_id = r.id
            cross join lateral jsonb_array_elements(v.history) entry
            where r.shk = p_shk and entry->>'at' is not null
              and entry->>'label' in ('ШК получен', 'Нет разделения', 'Вина исполнителя', 'Отправлен запрос',
                                      'Требуется перенос', 'Отправлено на пересчет', 'Заявка переоткрыта',
                                      'Заявка переоткрыта автоматически')
            union all
            select r.created_at, 'Фиксация · ' || incident.label, null, null, null, r.wh_id, null,
                   incident.label, case when incident.label='Два ШК' then nullif(btrim(case when r.shk1=p_shk then r.shk2 else r.shk1 end), '') end,
                   r.media, r.media2
            from public."2shk_rep" r
            cross join lateral (select case
                when r.eventtype ilike '%пуст%' then 'Пустая упаковка'
                when r.eventtype ilike '%два%' or regexp_replace(lower(r.eventtype), '\s+', '', 'g') like '%2шк%'
                     or btrim(r.eventtype) = '2' then 'Два ШК'
            end as label) incident
            where (r.shk1=p_shk or r.shk2=p_shk) and r.created_at is not null and incident.label is not null
        )
        select coalesce(jsonb_agg(jsonb_build_object(
            'at', page.at, 'label', page.label, 'actor_id', page.actor_id,
            'actor_name', coalesce(page.actor_name, left(nullif(btrim(u.fio), ''), 160)),
            'comment', page.comment, 'wh_id', page.wh_id, 'request_detail', page.request_detail,
            'warehouse', coalesce(wh.wh_name, case when page.wh_id='50144199' then 'СЦ Нижний Новгород Ларина' end, page.wh_id),
            'incident_type', page.incident_type, 'other_shk', page.other_shk, 'media', page.media, 'media2', page.media2
        ) order by page.at desc, page.label, page.actor_id), '[]'::jsonb)
        from (
            select distinct * from timeline
            order by at desc, label, actor_id, actor_name limit 100
        ) page
        left join public.users u on u.id::text = page.actor_id
        left join lateral (
            select nullif(btrim(w.wh_name), '') as wh_name
            from public.wh_rep w where w.wh_id=case when page.wh_id ~ '^[0-9]{1,32}$' then page.wh_id::numeric end
            order by wh_name limit 1
        ) wh on true
    );
end;
$$;

revoke all on function public.wms_embedded_item_history(text) from public, anon;
grant execute on function public.wms_embedded_item_history(text) to authenticated;
