-- Correct the saved status for an existing position using the Superset
-- snapshot already uploaded by the operator. This does not complete a task.
create or replace function public.wms_correct_superset_task_statuses(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_task record;
    v_entry record;
    v_corrections jsonb;
    v_items jsonb;
    v_codes text[];
    v_corrected integer := 0;
    v_rerouted integer := 0;
begin
    -- Keep the snapshot stable through correction and reclassification.
    perform c.shk
    from public.wms_superset_cache c
    where c.wh_id = '50144199' and c.shk in (select value->>'shk' from jsonb_array_elements(p_rows))
    order by c.shk
    for share;

    for v_task in
        select t.id, t.source_payload
        from public.wms_tasks t
        where t.id in (select (value->>'task_id')::uuid from jsonb_array_elements(p_rows))
          and not t.is_deleted and t.task_status <> 'Завершено'
          and (t.task_status <> 'Отложено' or t.reopen_after is null or t.reopen_after <= now())
          and jsonb_typeof(t.source_payload->'task_items') = 'array'
        order by t.id
        for update
    loop
        select jsonb_object_agg(ti.shk, jsonb_build_object(
            'previous_status', p.previous_status, 'last_status', c.last_status,
            'previous_zone', ti.task_type, 'minutes_delta', (c.last_status_ts - p.previous_ts) / 60000.0
        )) into v_corrections
        from jsonb_to_recordset(p_rows) as p(
            task_id uuid, shk text, previous_status text, previous_movement text,
            previous_ts bigint, last_status text, last_status_ts bigint
        )
        join public.wms_task_items ti on ti.task_id = p.task_id and ti.shk = p.shk
        join public.wms_superset_cache c on c.wh_id = '50144199' and c.shk = p.shk
        where p.task_id = v_task.id and ti.task_status <> 'Завершено'
          and btrim(ti.status) = p.previous_status and btrim(ti.movement) = p.previous_movement
          and c.last_status = p.last_status and c.last_status_ts = p.last_status_ts
          and c.last_status <> p.previous_status
          and p.previous_ts > 0 and c.last_status_ts > 0
          and abs(c.last_status_ts::numeric - p.previous_ts) < 600000
          and exists (
              select 1 from jsonb_array_elements(v_task.source_payload->'task_items') item
              where item->>'shk' = p.shk and btrim(item->>'status') = p.previous_status
          );
        if v_corrections is null then continue; end if;

        select jsonb_agg(
            case when v_corrections ? (item->>'shk')
                then jsonb_set(item, '{status}', v_corrections->(item->>'shk')->'last_status')
                else item
            end order by ordinal
        ) into v_items
        from jsonb_array_elements(v_task.source_payload->'task_items') with ordinality as entries(item, ordinal);

        select coalesce(array_agg(code order by first_position), '{}'::text[]) into v_codes
        from (
            select substring(upper(item->>'status'), '[A-Z]{3}') as code, min(ordinal) as first_position
            from jsonb_array_elements(v_items) with ordinality as entries(item, ordinal)
            group by 1
        ) codes where code is not null;

        -- The parent payload is the application's source of truth. Its
        -- existing sync trigger updates the corresponding child rows.
        update public.wms_tasks
        set source_payload = v_task.source_payload || jsonb_build_object(
            'task_items', v_items,
            'movement_status_options', v_codes,
            'status_code_label', case
                when cardinality(v_codes) > 3 then array_to_string(v_codes[1:3], '/') || '+' || (cardinality(v_codes) - 3)
                else array_to_string(v_codes, '/')
            end
        )
        where id = v_task.id;

        for v_entry in select key as shk, value as correction from jsonb_each(v_corrections) loop
            insert into public.wms_task_history (task_id, event_type, actor_name, payload)
            values (v_task.id, 'task_superset_status_corrected', 'Система',
                v_entry.correction || jsonb_build_object('shk', v_entry.shk,
                    'comment', v_entry.shk || ': ' || (v_entry.correction->>'previous_status')
                        || ' → ' || (v_entry.correction->>'last_status')));
            -- The correction is explicitly confirmed, including for tasks
            -- in the "Not started" state. Reuse the existing zone rules.
            perform public.wms_reclassify_active_item(v_task.id, v_entry.shk, true);
            if exists (
                select 1 from public.wms_task_items ti where ti.task_id = v_task.id and ti.shk = v_entry.shk
                  and ti.task_type is distinct from (v_entry.correction->>'previous_zone')
            ) then
                v_rerouted := v_rerouted + 1;
            end if;
            v_corrected := v_corrected + 1;
        end loop;
    end loop;

    return jsonb_build_object('corrected', v_corrected, 'rerouted', v_rerouted);
end;
$$;

revoke all on function public.wms_correct_superset_task_statuses(jsonb) from public, anon;
grant execute on function public.wms_correct_superset_task_statuses(jsonb) to authenticated;
