begin;

create or replace function public.wms_extension_no_shk_candidates(
    p_nm text,
    p_brand text,
    p_subject text
)
returns table (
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
        select s.item_text, s.item_type, s.area, s.created_at, s.photo_path,
               p_nm as candidate_nm, true as exact_nm, 0::real as score
        from public.intake_submissions s
        where s.matched_task_id is null and s.matched_pure_loss_id is null and s.matched_shk is null
          and (s.wb_nm_candidates @> jsonb_build_array(p_nm::bigint)
               or s.wb_nm_candidates @> jsonb_build_array(p_nm))
        order by s.created_at desc, s.id desc
        limit 12
    ),
    approximate as (
        select s.item_text, s.item_type, s.area, s.created_at, s.photo_path,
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
    select hit.item_text, hit.item_type, hit.area, hit.created_at, hit.photo_path, hit.candidate_nm, hit.exact_nm
    from (select * from exact union all select * from approximate) hit
    order by hit.exact_nm desc, hit.score desc, hit.created_at desc
    limit 12;
end;
$$;

revoke all on function public.wms_extension_no_shk_candidates(text,text,text) from public, anon;
grant execute on function public.wms_extension_no_shk_candidates(text,text,text) to authenticated;

commit;
