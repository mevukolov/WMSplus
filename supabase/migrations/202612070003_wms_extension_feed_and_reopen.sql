begin;

drop function if exists public.wms_extension_no_shk_candidates(text,text,text);

create function public.wms_extension_no_shk_candidates(
    p_nm text,
    p_brand text,
    p_subject text
)
returns table (
    id uuid,
    item_text text,
    item_type text,
    area text,
    created_at timestamptz,
    photo_path text,
    candidate_nm text,
    exact_nm boolean
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if not public.wms_has_extension_access('wms_ext_feed') then
        raise exception 'Нет доступа к ленте «Без ШК».' using errcode = '42501';
    end if;
    if p_nm is null or p_nm !~ '^[0-9]{1,16}$'
        or length(coalesce(p_brand, '')) > 160 or length(coalesce(p_subject, '')) > 160 then
        raise exception 'Некорректные данные товара.' using errcode = '22023';
    end if;

    return query
    with product as (
        select coalesce(nullif(lower(btrim(p_brand)), ''), lower(btrim(d.brand)), '') as brand,
               coalesce(lower(btrim(p_subject)), '') as subject,
               coalesce(lower(btrim(d.name)), '') as name
        from (values (p_nm)) as w(nm)
        left join public.wms_nm_directory d on d.nm = w.nm
    ),
    exact as (
        select s.id, s.item_text, s.item_type, s.area, s.created_at, s.photo_path,
               p_nm as candidate_nm, true as exact_nm, 0::real as score
        from public.intake_submissions s
        where s.matched_task_id is null and s.matched_pure_loss_id is null and s.matched_shk is null
          and (s.wb_nm_candidates @> jsonb_build_array(p_nm::bigint)
               or s.wb_nm_candidates @> jsonb_build_array(p_nm))
        order by s.created_at desc, s.id desc
        limit 12
    ),
    approximate as (
        select s.id, s.item_text, s.item_type, s.area, s.created_at, s.photo_path,
               guess.nm as candidate_nm, false as exact_nm,
               greatest(guess.score, label.score * 0.6::real) as score
        from public.intake_submissions s
        cross join product q
        cross join lateral (
            select public.word_similarity(q.subject, lower(concat_ws(' ', s.item_text, s.item_type, s.category))) as score
        ) label
        left join lateral (
            select d.nm, (m.name_score + m.brand_score) / 2::real as score
            from jsonb_array_elements_text(
                case when jsonb_typeof(s.wb_nm_candidates) = 'array' then s.wb_nm_candidates else '[]'::jsonb end
            ) n(nm)
            join public.wms_nm_directory d on d.nm = n.nm
            cross join lateral (
                select greatest(public.similarity(q.name, lower(btrim(d.name))),
                                public.word_similarity(q.subject, lower(btrim(d.name)))) as name_score,
                       public.similarity(q.brand, lower(btrim(d.brand))) as brand_score
            ) m
            where q.brand not in ('', 'нет бренда', 'без бренда') and m.brand_score >= 0.35
              and m.name_score >= 0.5
            order by score desc, d.nm
            limit 1
        ) guess on true
        where s.created_at >= now() - interval '30 days'
          and s.matched_task_id is null and s.matched_pure_loss_id is null and s.matched_shk is null
          and not coalesce(s.wb_nm_candidates @> jsonb_build_array(p_nm::bigint)
                           or s.wb_nm_candidates @> jsonb_build_array(p_nm), false)
          and (guess.nm is not null or (length(q.subject) >= 3 and label.score >= 0.55))
        order by score desc, s.created_at desc, s.id desc
        limit 12
    )
    select hit.id, hit.item_text, hit.item_type, hit.area, hit.created_at, hit.photo_path, hit.candidate_nm, hit.exact_nm
    from (select * from exact union all select * from approximate) hit
    order by hit.exact_nm desc, hit.score desc, hit.created_at desc
    limit 12;
end;
$$;

revoke all on function public.wms_extension_no_shk_candidates(text,text,text) from public, anon;
grant execute on function public.wms_extension_no_shk_candidates(text,text,text) to authenticated;

create or replace function public.wms_extension_no_shk_card(p_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if not public.wms_has_extension_access('wms_ext_feed') then
        raise exception 'Нет доступа к ленте «Без ШК».' using errcode = '42501';
    end if;
    return (
        select jsonb_build_object(
            'id', s.id, 'item_text', s.item_text, 'item_type', s.item_type, 'category', s.category,
            'area', s.area, 'full_name', s.full_name, 'employee_id', s.employee_id,
            'created_at', s.created_at, 'photo_path', s.photo_path, 'sticker_code', s.sticker_code,
            'no_shk_bucket', s.no_shk_bucket, 'wb_nm_candidates', s.wb_nm_candidates,
            'wb_nm_checked_at', s.wb_nm_checked_at, 'matched_task_id', s.matched_task_id,
            'matched_pure_loss_id', s.matched_pure_loss_id, 'matched_shk', s.matched_shk,
            'wb_nm_info', (
                select jsonb_agg(jsonb_build_object('nm', cand.nm, 'name', d.name, 'brand', d.brand) order by cand.ord)
                from jsonb_array_elements_text(case when jsonb_typeof(s.wb_nm_candidates) = 'array'
                    then s.wb_nm_candidates else '[]'::jsonb end) with ordinality cand(nm, ord)
                left join public.wms_nm_directory d on d.nm = cand.nm
            )
        )
        from public.intake_submissions s where s.id = p_id
    );
end;
$$;

create or replace function public.wms_extension_reopen_targets(p_shk text)
returns table (task_id uuid, label text, task_type text, completed_at timestamptz, updated_at timestamptz, item_count int)
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if not public.wms_has_extension_access('wms_ext_tasks')
        or not public.wms_has_extension_access('wms_ext_task_status') then
        raise exception 'Нет доступа к переоткрытию задач из истории.' using errcode = '42501';
    end if;
    if p_shk is null or p_shk !~ '^[0-9]{6,32}$' then
        raise exception 'Некорректный ШК.' using errcode = '22023';
    end if;
    if public.wms_embedded_item_task_status(p_shk) <> 'completed' then return; end if;
    return query
    select t.id, coalesce(nullif(t.title, ''), 'Задача ОПП'), t.task_type,
           t.completed_at, t.updated_at, cardinality(t.source_shk_ids)
    from public.wms_tasks t
    where t.source_shk_ids @> array[p_shk] and not t.is_deleted
      and t.task_status = 'Завершено' and t.task_type is distinct from 'Чистые списания'
      and not exists (select 1 from public.wms_task_items i
          where i.task_id = t.id and i.shk = p_shk and i.task_type = 'Чистые списания')
    order by coalesce(t.completed_at, t.updated_at) desc, t.id;
end;
$$;

create or replace function public.wms_extension_reopen_task(p_task_id uuid, p_shk text, p_expected_updated_at timestamptz)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
    actor record;
    task public.wms_tasks%rowtype;
    reopened timestamptz := statement_timestamp();
begin
    select u.id::text, u.fio into actor from public.users u
    where u.auth_uid = auth.uid() and u.accesses @> array['wms_ext_tasks', 'wms_ext_task_status'];
    if not found then
        raise exception 'Нет доступа к переоткрытию задач из истории.' using errcode = '42501';
    end if;
    select t.* into task from public.wms_tasks t
    where t.id = p_task_id and not t.is_deleted and t.task_status = 'Завершено'
      and t.updated_at is not distinct from p_expected_updated_at
    for no key update;
    if not found or not exists (
        select 1 from public.wms_extension_reopen_targets(p_shk) r where r.task_id = p_task_id
    ) then
        raise exception 'Задача изменилась. Обновите историю товара.';
    end if;
    if exists (
        select 1 from public.wms_tasks t
        where t.id <> p_task_id and not t.is_deleted and t.task_status <> 'Завершено'
          and t.source_shk_ids && task.source_shk_ids
    ) then
        raise exception 'По одному из ШК уже есть активная или отложенная задача.';
    end if;

    update public.wms_tasks t
    set task_status = 'Не начато', opp_verdict = 'Не выбран', completed_at = null,
        reopen_after = null, reopened_at = reopened, updated_at = reopened,
        source_payload = coalesce(t.source_payload, '{}'::jsonb) || jsonb_build_object('wms_review',
            jsonb_build_object('manual_reopen_at', reopened, 'manual_reopen_by_id', actor.id,
                               'manual_reopen_by_name', actor.fio))
    where t.id = p_task_id;

    update public.wms_task_items i
    set task_status = 'Не начато', opp_verdict = 'Не выбран', completed_at = null,
        reopen_after = null, updated_at = reopened
    where i.task_id = p_task_id and i.shk = any(task.source_shk_ids)
      and i.task_type is distinct from 'Чистые списания' and i.task_status = 'Завершено';

    insert into public.wms_task_history (task_id, event_type, actor_employee_id, actor_name, payload, created_at)
    values (p_task_id, 'task_reopened', actor.id, actor.fio, jsonb_build_object('title', task.title), reopened);
end;
$$;

revoke all on function public.wms_extension_no_shk_card(uuid) from public, anon;
revoke all on function public.wms_extension_reopen_targets(text) from public, anon;
revoke all on function public.wms_extension_reopen_task(uuid,text,timestamptz) from public, anon;
grant execute on function public.wms_extension_no_shk_card(uuid) to authenticated;
grant execute on function public.wms_extension_reopen_targets(text) to authenticated;
grant execute on function public.wms_extension_reopen_task(uuid,text,timestamptz) to authenticated;

commit;
