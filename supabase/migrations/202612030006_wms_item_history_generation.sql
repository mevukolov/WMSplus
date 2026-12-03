begin;

create index if not exists shk_rep_generation_shk_idx
    on public.shk_rep (shk)
    where operation = 'Генерация ШК';

create or replace function public.wms_extension_item_history(p_shk text)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare
    existing_history jsonb := public.wms_item_history_for_access(p_shk, 'wms_ext_history');
begin
    return (
        with generation_log as (
            select r.operation_id, r.emp, r.place,
                   case when r.date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ].*(Z|[+-][0-9]{2}:[0-9]{2})$'
                         and pg_catalog.pg_input_is_valid(r.date, 'timestamptz')
                        then r.date::timestamptz end as at
            from public.shk_rep r
            where r.shk = p_shk and r.operation = 'Генерация ШК'
        ),
        last_generations as (
            select * from generation_log where at is not null
            order by at desc, operation_id desc
            limit 100
        ),
        events as (
            select (entry->>'at')::timestamptz as at, null::bigint as operation_id, entry
            from jsonb_array_elements(existing_history) entry
            union all
            select g.at, g.operation_id, jsonb_build_object(
                'at', g.at,
                'label', 'Генерация ШК',
                'actor_id', case when g.emp ~ '^[0-9]{1,32}$' then g.emp end,
                'actor_name', left(nullif(btrim(u.fio), ''), 160),
                'warehouse', coalesce(wh.name, site.wh_id::text)
            )
            from last_generations g
            left join public.users u on u.id = g.emp
            left join lateral (
                select case when min(p.wh_id) = max(p.wh_id) then min(p.wh_id) end as wh_id
                from public.places p where p.place = g.place
            ) site on true
            left join lateral (
                select min(nullif(btrim(w.wh_name), '')) as name
                from public.wh_rep w where w.wh_id = site.wh_id
            ) wh on true
        )
        select coalesce(jsonb_agg(entry order by at desc, operation_id desc nulls last, entry->>'label'), '[]'::jsonb)
        from (
            select * from events order by at desc, operation_id desc nulls last, entry->>'label' limit 100
        ) page
    );
end;
$$;

commit;
