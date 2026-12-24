begin;
create table public.report_commands(
 id uuid primary key default gen_random_uuid(), node uuid not null references public.report_nodes on delete cascade,
 actor uuid not null, action text not null check(action in ('restart','backfill')),
 created timestamptz not null default now(), deadline timestamptz not null default now()+interval '5 minutes',
 status text not null default 'queued');
alter table public.report_commands enable row level security;
revoke all on public.report_commands from public,anon,authenticated;
create index on public.report_commands(node,created desc);
create function public.report_command(target uuid, operation text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']) then raise insufficient_privilege; end if;
 if operation='logout' then
 delete from public.display_hub_devices where approved_by=auth.uid() and challenge=target;
 return found;
 end if;
 perform 1 from public.report_nodes where id=target and seen>now()-interval '4 minutes' and stats->>'control'='1' for update;
 if not found or exists(select from public.report_commands where node=target and
 (created>now()-interval '30 seconds' or (deadline>now() and (status in ('queued','sent') or (status='running' and operation='backfill'))))) then return false; end if;
 insert into public.report_commands(node,actor,action) values(target,auth.uid(),operation);
 return true;
end;
$$;
create function public.report_worker(p_key text,step text,job uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare n uuid; cmd public.report_commands;
begin
 if length(p_key)<>64 then return null; end if;
 select r.id into n from public.report_nodes r join public.users u on u.auth_uid=r.owner_id where digest=sha256(decode(p_key,'hex')) and to_jsonb(u.accesses)?'mobile_app' for update of r;
 if not found then return null; end if;
 if step in ('dispatch','start') then
 update public.report_commands c set status=case when step='dispatch' then 'sent' else 'running' end,
 deadline=case when step='dispatch' then now()+interval '7 minutes' else now()+interval '13 minutes' end
 where c.id=(select id from public.report_commands where node=n and deadline>now() and status=case when step='dispatch' then 'queued' else 'sent' end
 and exists(select from public.users where auth_uid=actor and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth'])
 order by created desc limit 1) returning * into cmd;
 if found then return jsonb_build_object('id',cmd.id,'action',cmd.action); end if;
 elsif step in ('done','failed') then
 update public.report_commands set status=step where id=job and node=n and (status='running' or (status='sent' and step='failed'));
 end if;
 return null;
end;
$$;
revoke all on function public.report_command(uuid,text),public.report_worker(text,text,uuid) from public,anon,authenticated;
grant execute on function public.report_command(uuid,text) to authenticated;
grant execute on function public.report_worker(text,text,uuid) to anon,authenticated;
create or replace function public.report_devices(p_enabled boolean default null,p_before bigint default null) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']) then raise insufficient_privilege; end if;
 if p_enabled then insert into public.report_subscribers values(auth.uid()) on conflict do nothing;
 elsif p_enabled=false then delete from public.report_subscribers where uid=auth.uid(); end if;
 return jsonb_build_object('enabled',exists(select from public.report_subscribers where uid=auth.uid()),
 'screens',(select jsonb_agg(jsonb_build_object('id',challenge,'name',left(challenge::text,6),'seen',last_seen,'expires',expires_at) order by expires_at desc)
 from public.display_hub_devices where approved_by=auth.uid() and expires_at>now()),
 'servers',(select jsonb_agg(jsonb_build_object('id',report_nodes.id,'command',(select jsonb_build_object('action',action,'created',created,'status',case when status in ('queued','running','sent') and deadline<now() then 'expired' else status end) from public.report_commands where node=report_nodes.id order by created desc limit 1),'name',label,'seen',seen,'offline',offline,'stats',stats) order by seen desc) from public.report_nodes),
 'errors',(select jsonb_agg(x order by seq desc) from (select f.seq,f.happened,f.message,n.label from public.report_faults f join public.report_nodes n on n.id=f.node where p_before is null or f.seq<p_before order by f.seq desc limit 50)x));
end;
$$;
notify pgrst,'reload schema'; commit;
