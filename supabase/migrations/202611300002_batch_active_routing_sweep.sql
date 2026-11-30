-- Scan a bounded page of active items, and only send changed routes back
-- for explicitly confirmed application.
create or replace function public.wms_plan_active_routing_page(p_after_shk text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    with page as materialized (
        select ti.task_id, ti.shk
        from public.wms_task_items ti
        join public.wms_tasks t on t.id = ti.task_id
        where ti.task_status <> 'Завершено' and ti.shk > coalesce(p_after_shk, '')
          and not t.is_deleted and t.task_status <> 'Завершено'
          and ti.shk = any(t.source_shk_ids)
        order by ti.shk
        limit 1500
    ), changes as (
        select p.task_id, p.shk, r.current_zone, r.target_zone
        from page p cross join lateral public.wms_compute_reroute_target(p.task_id, p.shk) r
    )
    select jsonb_build_object(
        'next_shk', (select case when count(*) = 1500 then max(shk) end from page),
        'scanned', (select count(*) from page),
        'changes', coalesce((select jsonb_agg(to_jsonb(changes) order by shk) from changes), '[]'::jsonb)
    );
$$;

create or replace function public.wms_apply_active_routing_batch(p_changes jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_change record;
    v_moved integer := 0;
begin
    if jsonb_array_length(p_changes) > 25 then
        raise exception 'Active routing batch supports up to 25 changes';
    end if;

    for v_change in
        select task_id, shk, current_zone, target_zone
        from jsonb_to_recordset(p_changes) as change(task_id uuid, shk text, current_zone text, target_zone text)
        order by task_id, shk
    loop
        -- Recheck ownership and routing after locking the parent. A planned
        -- change may already have been applied or have become obsolete.
        perform 1 from public.wms_tasks t
        where t.id = v_change.task_id and not t.is_deleted and t.task_status <> 'Завершено'
          and v_change.shk = any(t.source_shk_ids)
        for no key update;
        if not found then continue; end if;

        if not exists (
            select 1 from public.wms_compute_reroute_target(v_change.task_id, v_change.shk) r
            where r.current_zone = v_change.current_zone and r.target_zone = v_change.target_zone
        ) then continue; end if;

        if public.wms_reclassify_active_item(v_change.task_id, v_change.shk, true) then
            v_moved := v_moved + 1;
        end if;
    end loop;
    return v_moved;
end;
$$;

revoke all on function public.wms_plan_active_routing_page(text) from public, anon;
revoke all on function public.wms_apply_active_routing_batch(jsonb) from public, anon;
grant execute on function public.wms_plan_active_routing_page(text) to authenticated;
grant execute on function public.wms_apply_active_routing_batch(jsonb) to authenticated;
