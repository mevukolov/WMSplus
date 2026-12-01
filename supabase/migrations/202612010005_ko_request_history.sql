create index wms_mobile_separation_requests_history_idx
    on public.wms_mobile_separation_requests (created_at desc, id desc);

create function public.wms_ko_request_history(
    p_before_created_at timestamptz default null, p_before_id uuid default null
)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
    if public.wms_ko_actor_employee_id() is null then
        raise exception 'Нет доступа к задачам ОПП.' using errcode = '42501';
    end if;
    if (p_before_created_at is null) <> (p_before_id is null) then
        raise exception 'Некорректная позиция в истории заявок.';
    end if;

    return (
        select coalesce(jsonb_agg(to_jsonb(page) order by page.created_at desc, page.id desc), '[]'::jsonb)
        from (
            select r.id, r.created_at, r.executor_employee_id, r.separation_date, r.writeoff_amount, r.status, r.shk,
                   v.verdict, v.reopen_after, v.reopened_at
            from public.wms_mobile_separation_requests r
            left join public.wms_ko_request_reviews v on v.request_id = r.id
            where p_before_created_at is null or (r.created_at, r.id) < (p_before_created_at, p_before_id)
            order by r.created_at desc, r.id desc
            limit 51
        ) page
    );
end;
$$;

revoke all on function public.wms_ko_request_history(timestamptz, uuid) from public, anon;
grant execute on function public.wms_ko_request_history(timestamptz, uuid) to authenticated;
