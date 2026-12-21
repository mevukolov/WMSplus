-- Use the same row-level access as the mobile movement report. Determine
-- each vehicle's latest record before checking whether it is still on site.
create function public.wms_oprr_yard()
returns table (vehicle_number text, status text, gate_started_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
    with movement as (
        select d.movement_date, item.value as record, item.position,
               regexp_replace(upper(btrim(item.value->>'vehicle_number')), '[[:space:]-]+', '', 'g') as plate
        from public.wms_oprr_movement_days as d
        cross join lateral jsonb_array_elements(d.operations) with ordinality as item(value, position)
        where d.movement_date between (now() at time zone 'Europe/Moscow')::date - 29
                                  and (now() at time zone 'Europe/Moscow')::date
    ), latest as (
        select distinct on (plate) movement_date, record
        from movement
        where plate <> ''
        order by plate, movement_date desc, position desc
    ), open_vehicles as (
        select movement_date, record->>'vehicle_number' as vehicle_number,
               case lower(regexp_replace(btrim(record->>'status'), '[[:space:]]*/[[:space:]]*', '/', 'g'))
                   when 'готов' then 'Готов'
                   when 'отдых' then 'Отдых'
                   when 'ожидает р/л' then 'Ожидает р/л'
               end as status,
               case when btrim(record->>'at_gate') ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
                   then btrim(record->>'at_gate')::time end as gate_time,
               case when btrim(record->>'arrival') ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
                   then btrim(record->>'arrival')::time end as arrival_time
        from latest
        where coalesce(btrim(record->>'departure'), '') in ('', '-', '–', '—')
    )
    select v.vehicle_number, v.status,
           (
               v.movement_date + v.gate_time
               -- A late arrival followed by a much earlier clock time has
               -- crossed midnight within the same movement record.
               + case when v.arrival_time - v.gate_time >= interval '12 hours'
                      then interval '1 day' else interval '0' end
           ) at time zone 'Europe/Moscow' as gate_started_at
    from open_vehicles as v
    where v.status is not null
    order by gate_started_at asc nulls last, v.vehicle_number;
$$;

revoke all on function public.wms_oprr_yard() from public, anon, authenticated;
grant execute on function public.wms_oprr_yard() to authenticated;
