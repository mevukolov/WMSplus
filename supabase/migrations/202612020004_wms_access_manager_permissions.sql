begin;

create function public.wms_can_manage_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.users
        where auth_uid = auth.uid() and to_jsonb(accesses) ? 'access_manager'
    );
$$;
revoke all on function public.wms_can_manage_access() from public, anon;
grant execute on function public.wms_can_manage_access() to authenticated;

do $$
begin
    if not exists (
        select 1 from public.users
        where auth_uid is not null and to_jsonb(accesses) ? 'access_manager'
    ) then
        raise exception 'No authenticated Access Manager administrator';
    end if;
end;
$$;

drop policy users_authenticated_all on public.users;
create policy users_authenticated_read on public.users for select to authenticated using (true);
create policy users_access_manager_all on public.users for all to authenticated
    using ((select public.wms_can_manage_access()))
    with check ((select public.wms_can_manage_access()));
create policy users_update_own_warehouse on public.users for update to authenticated
    using (auth_uid = (select auth.uid())) with check (auth_uid = (select auth.uid()));

create function public.wms_restrict_employee_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if current_user = 'authenticated' and old.auth_uid is not null
        and to_jsonb(old.accesses) ? 'access_manager'
        and (tg_op = 'DELETE' or new.auth_uid is null or not (coalesce(to_jsonb(new.accesses), '[]'::jsonb) ? 'access_manager')) then
        perform pg_advisory_xact_lock(281023, 5);
        if not exists (
            select 1 from public.users
            where id <> old.id and auth_uid is not null and to_jsonb(accesses) ? 'access_manager'
        ) then
            raise exception 'Cannot remove the last Access Manager administrator' using errcode = '42501';
        end if;
    end if;
    if tg_op = 'DELETE' then return old; end if;
    if current_user = 'authenticated' and not public.wms_can_manage_access()
        and (to_jsonb(new) - 'user_wh_id') is distinct from (to_jsonb(old) - 'user_wh_id') then
        raise exception 'Only Access Manager administrators may edit employee access' using errcode = '42501';
    end if;
    return new;
end;
$$;
revoke all on function public.wms_restrict_employee_update() from public, anon, authenticated;
create trigger wms_restrict_employee_update before update or delete on public.users
    for each row execute function public.wms_restrict_employee_update();

drop policy pages_authenticated_all on public.pages;
create policy pages_authenticated_read on public.pages for select to authenticated using (true);
create policy pages_access_manager_all on public.pages for all to authenticated
    using ((select public.wms_can_manage_access()))
    with check ((select public.wms_can_manage_access()));
revoke truncate, trigger on public.users, public.pages from authenticated;

commit;
