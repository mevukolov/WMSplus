set local search_path = public, extensions;

create index wms_mobile_separation_requests_search_idx
    on public.wms_mobile_separation_requests using gin
    ((coalesce(shk, '') || ' ' || executor_employee_id || ' ' || requester_employee_id || ' ' || id::text || ' ' || status) gin_trgm_ops);

create index wms_ko_request_reviews_search_idx
    on public.wms_ko_request_reviews using gin
    ((coalesce(writeoff_type, '') || ' ' || coalesce(defect_type, '') || ' ' || coalesce(verdict, '')) gin_trgm_ops);

create function public.wms_search_ko_requests(p_query text default null, p_date date default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
    v_query text := nullif(regexp_replace(btrim(p_query), '[[:space:]]+', ' ', 'g'), '');
    v_pattern text;
    v_start timestamptz := p_date::timestamp at time zone 'Europe/Moscow';
    v_end timestamptz := (p_date + 1)::timestamp at time zone 'Europe/Moscow';
begin
    if public.wms_ko_actor_employee_id() is null or (v_query is null and p_date is null) then
        return '[]'::jsonb;
    end if;

    if v_query ~ '^[0-9 ]+$' then
        v_query := replace(v_query, ' ', '');
    end if;
    if lower(v_query) not in ('ко', 'ko') then
        v_pattern := '%' || replace(replace(replace(v_query, chr(92), chr(92) || chr(92)),
                                        '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
    end if;

    return (
        select coalesce(jsonb_agg(to_jsonb(page) - 'match_rank' order by page.match_rank, page.created_at desc, page.id desc), '[]'::jsonb)
        from (
            select r.id, r.shk, r.executor_employee_id, r.requester_employee_id,
                   r.status, r.created_at, r.separation_date, r.writeoff_amount,
                   v.verdict, v.reopen_after, v.reopened_at, v.writeoff_type, v.defect_type,
                   case
                       when v_query = r.shk or lower(v_query) = r.id::text then 0
                       when v_query in (r.executor_employee_id, r.requester_employee_id) then 1
                       else 2
                   end as match_rank
            from public.wms_mobile_separation_requests r
            left join public.wms_ko_request_reviews v on v.request_id = r.id
            where (p_date is null or (r.created_at >= v_start and r.created_at < v_end))
              and (v_pattern is null or r.id in (
                  select req.id
                  from public.wms_mobile_separation_requests req
                  where (coalesce(req.shk, '') || ' ' || req.executor_employee_id || ' ' || req.requester_employee_id || ' ' || req.id::text || ' ' || req.status) ilike v_pattern
                  union
                  select review.request_id
                  from public.wms_ko_request_reviews review
                  where (coalesce(review.writeoff_type, '') || ' ' || coalesce(review.defect_type, '') || ' ' || coalesce(review.verdict, '')) ilike v_pattern
              ))
            order by match_rank, r.created_at desc, r.id desc
            limit 50
        ) page
    );
end;
$$;

revoke all on function public.wms_search_ko_requests(text, date) from public, anon;
grant execute on function public.wms_search_ko_requests(text, date) to authenticated;
