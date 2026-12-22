-- Send arrival times and counts without exposing the full shipment cards
-- on the analytics screens. The existing source table RLS applies.
create function public.wms_oprr_arrival_analytics()
returns table (
    movement_date date,
    operation_count integer,
    synced_at timestamptz,
    arrival_seconds integer[]
)
language sql
stable
security invoker
set search_path = ''
as $$
    select d.movement_date, d.operation_count, d.synced_at,
           coalesce(a.arrival_seconds, array[]::integer[])
    from public.wms_oprr_movement_days as d
    cross join lateral (
        select array_agg(secondday order by secondday) filter (where secondday is not null) as arrival_seconds
        from (
            select case
                       when btrim(item->>'arrival') ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
                       then extract(epoch from btrim(item->>'arrival')::time)::integer
                   end as secondday
            from jsonb_array_elements(d.operations) as item
        ) as arrivals
    ) as a
    where d.movement_date between (now() at time zone 'Europe/Moscow')::date - 29
                              and (now() at time zone 'Europe/Moscow')::date
    order by d.movement_date desc;
$$;

revoke all on function public.wms_oprr_arrival_analytics() from public, anon, authenticated;
grant execute on function public.wms_oprr_arrival_analytics() to authenticated;
