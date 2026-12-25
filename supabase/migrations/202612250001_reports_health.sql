begin;
alter table public.report_nodes add column probe uuid, add column probed_at timestamptz, add column response_at timestamptz, add column notified boolean not null default false;
update public.report_nodes set notified=offline;
create function public.report_probe(target uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare token uuid;
begin
 if not exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']) then raise insufficient_privilege; end if;
 update public.report_nodes set probe=gen_random_uuid(),probed_at=clock_timestamp(),response_at=null
 where id=target and (probed_at is null or response_at is not null or probed_at<now()-interval '2 minutes') returning probe into token;
 return coalesce(token,(select probe from public.report_nodes where id=target));
end;
$$;
revoke all on function public.report_probe(uuid) from public,anon;
grant execute on function public.report_probe(uuid) to authenticated;
create or replace function public.report_ping(p_key text,p_stats jsonb,p_errors jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare n public.report_nodes; added integer; msg text;
begin
 if length(p_key)<>64 or length(p_stats::text)>4096 or jsonb_array_length(p_errors)>100 then return false; end if;
 select * into n from public.report_nodes where digest=sha256(decode(p_key,'hex')) for update;
 if not found or not exists(select from public.users where auth_uid=n.owner_id and to_jsonb(accesses)?'mobile_app') then return false; end if;
 with inserted as (insert into public.report_faults(node,event,happened,message)
 select n.id,e.id,e.ts,left(e.msg,350) from jsonb_to_recordset(p_errors) e(id uuid,ts timestamptz,msg text) on conflict do nothing returning message)
 select count(*) into added from inserted where message not like 'Ошибка связи мониторинга:%' and message not like 'Нет подтверждения команды:%';
 if n.notified then msg:='Связь восстановлена. '; end if;
 if p_stats->>'ac'='0' and (n.stats->>'ac') is distinct from '0' then msg:=concat(msg,'Нет сетевого питания. ');
 elsif p_stats->>'ac'='1' and n.stats->>'ac'='0' then msg:=concat(msg,'Питание восстановлено. '); end if;
 if added>0 and (n.warned is null or n.warned<now()-interval '10 minutes') then
 msg:=concat(msg,'Ошибок: ',added,'. Проверьте журнал.');
 n.warned:=now();
 end if;
 if msg is not null then perform public.report_alert(n.label||' · '||msg); end if;
 update public.report_nodes set seen=clock_timestamp(),offline=false,notified=false,response_at=case when n.probed_at<=statement_timestamp() and n.response_at is null then clock_timestamp() else n.response_at end,stats=p_stats,warned=n.warned where id=n.id;
 return true;
end;
$$;
create or replace function public.report_watch() returns void language plpgsql security definer set search_path='' as $$
declare n record;
begin
 update public.report_nodes set offline=true where not offline and seen<now()-interval '4 minutes';
 for n in update public.report_nodes set notified=true where offline and not notified and seen<now()-interval '15 minutes' returning label loop
 perform public.report_alert(n.label||' · Нет связи более 15 минут. Проверьте питание, сеть и службу мониторинга.');
 end loop;
 for n in update public.report_nodes set stalled=true
 where not offline and not stalled and coalesce(stats->>'checked','') < to_char((now()-interval '12 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS')
 returning label loop
 perform public.report_alert(n.label||' · ПК на связи, но нет свежей проверки парсера. Проверьте задачу выгрузки.');
 end loop;
 update public.report_nodes set stalled=false where stalled and stats->>'checked'>=to_char((now()-interval '12 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS');
 delete from public.report_alerts where created_at<now()-interval '7 days';
end;
$$;
create or replace function public.report_devices(p_enabled boolean default null,p_before bigint default null) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']) then raise insufficient_privilege; end if;
 if p_enabled then insert into public.report_subscribers values(auth.uid()) on conflict do nothing;
 elsif p_enabled=false then delete from public.report_subscribers where uid=auth.uid(); end if;
 return jsonb_build_object('enabled',exists(select from public.report_subscribers where uid=auth.uid()),
 'screens',(select jsonb_agg(jsonb_build_object('id',challenge,'name',left(challenge::text,6),'seen',last_seen,'expires',expires_at) order by expires_at desc)
 from public.display_hub_devices where approved_by=auth.uid() and expires_at>now()),
 'servers',(select jsonb_agg(jsonb_build_object('id',report_nodes.id,'probe',probe,'response',response_at,'late',seen<now()-interval '2 minutes','command',(select jsonb_build_object('action',action,'created',created,'status',case when status in ('queued','running','sent') and deadline<now() then 'expired' else status end) from public.report_commands where node=report_nodes.id order by created desc limit 1),'name',label,'seen',seen,'offline',offline,'stats',stats) order by seen desc) from public.report_nodes),
 'errors',(select jsonb_agg(x order by seq desc) from (select f.seq,f.happened,f.message,n.label from public.report_faults f join public.report_nodes n on n.id=f.node where p_before is null or f.seq<p_before order by f.seq desc limit 50)x));
end;
$$;
notify pgrst,'reload schema'; commit;
