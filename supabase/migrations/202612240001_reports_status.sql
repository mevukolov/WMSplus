begin;
create table public.reports_login_status (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 requested_at timestamptz not null default now()
);
alter table public.reports_login_status enable row level security;
revoke all on public.reports_login_status from public,anon,authenticated;
create function public.reports_login_request(needed boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if public.hub_can_upload() is not true then raise insufficient_privilege; end if;
 if needed then
 insert into public.reports_login_status(owner_id) values(auth.uid()) on conflict do nothing;
 else
 delete from public.reports_login_status where owner_id=auth.uid();
 end if;
 return true;
end;
$$;
create function public.reports_pending() returns timestamptz language sql stable security definer set search_path='' as $$
select min(s.requested_at) from public.reports_login_status s join public.users u on u.auth_uid=s.owner_id
where to_jsonb(u.accesses) ? 'mobile_app' and exists (
 select from public.users where auth_uid=auth.uid() and to_jsonb(accesses) ?& array['mobile_app','mobile_server_auth']);
$$;
revoke all on function public.reports_login_request(boolean),public.reports_pending() from public,anon;
grant execute on function public.reports_login_request(boolean),public.reports_pending() to authenticated;
notify pgrst,'reload schema';
commit;
