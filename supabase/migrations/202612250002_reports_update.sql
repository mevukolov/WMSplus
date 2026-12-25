begin;
create table public.report_release(singleton boolean primary key check(singleton), version text not null check(version ~ '^[0-9]+[.][0-9]+$'),bundle jsonb not null);
alter table public.report_release enable row level security;
revoke all on public.report_release from public,anon,authenticated;
alter table public.report_commands drop constraint report_commands_action_check,
 add constraint report_commands_action_check check(action in ('update','restart','backfill'));
create function public.report_latest() returns text language sql stable security definer set search_path='' as $$
 select version from public.report_release where exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']);
$$;
revoke all on function public.report_latest() from public,anon;
grant execute on function public.report_latest() to authenticated;
create or replace function public.report_command(target uuid, operation text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']) then raise insufficient_privilege; end if;
 if operation='logout' then
 delete from public.display_hub_devices where approved_by=auth.uid() and challenge=target;
 return found;
 end if;
 perform 1 from public.report_nodes where id=target and seen>now()-interval '4 minutes' and stats->>'control'='1'
 and (operation<>'update' or (stats->>'updater'='1' and exists(
 select from public.report_release where string_to_array(version,'.')::int[]>string_to_array(stats->>'version','.')::int[]))) for update;
 if not found or exists(select from public.report_commands where node=target and
 (created>now()-interval '30 seconds' or (deadline>now() and (status in ('queued','sent') or (status='running' and (operation in ('update','backfill') or action='update')))))) then return false; end if;
 insert into public.report_commands(node,actor,action) values(target,auth.uid(),operation);
 return true;
end;
$$;
create or replace function public.report_worker(p_key text,step text,job uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare n uuid; cmd public.report_commands;
begin
 if length(p_key)<>64 then return null; end if;
 select r.id into n from public.report_nodes r join public.users u on u.auth_uid=r.owner_id where digest=sha256(decode(p_key,'hex')) and to_jsonb(u.accesses)?'mobile_app' for update of r;
 if not found then return null; end if;
 if step in ('dispatch','start') then
 update public.report_commands c set status=case when c.action='update' then 'running' when step='dispatch' then 'sent' else 'running' end,
 deadline=case when step='dispatch' then now()+interval '7 minutes' else now()+interval '13 minutes' end
 where c.id=(select id from public.report_commands where node=n and deadline>now() and status=case when step='dispatch' then 'queued' else 'sent' end
 and exists(select from public.users where auth_uid=actor and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth'])
 order by created desc limit 1) returning * into cmd;
 if found and cmd.action='update' then
 return jsonb_build_object('id',cmd.id,'action',cmd.action,'bundle',(select bundle from public.report_release));
 end if;
 if found then return jsonb_build_object('id',cmd.id,'action',cmd.action); end if;
 elsif step in ('done','failed') then
 update public.report_commands set status=step where id=job and node=n and (status='running' or (status='sent' and step='failed'));
 end if;
 return null;
end;
$$;
commit;
