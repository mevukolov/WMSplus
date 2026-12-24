begin;
alter table public.display_hub_devices add column last_seen timestamptz;
create table public.report_nodes(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users on delete cascade,
 digest bytea unique not null, label text not null, seen timestamptz default now(), offline boolean default false,
 stats jsonb not null default '{}', warned timestamptz);
create table public.report_faults(
 seq bigint generated always as identity primary key, node uuid references public.report_nodes on delete cascade,
 event uuid not null, happened timestamptz not null, message text not null, unique(node,event));
create table public.report_subscribers(uid uuid primary key references auth.users on delete cascade);
create table public.report_alerts(id uuid primary key default gen_random_uuid(), body text not null, created_at timestamptz default now());
alter table public.report_nodes enable row level security;
alter table public.report_faults enable row level security;
alter table public.report_subscribers enable row level security;
alter table public.report_alerts enable row level security;
revoke all on public.report_nodes,public.report_faults,public.report_subscribers,public.report_alerts from public,anon,authenticated;

create function public.report_register(p_hash text,p_label text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.hub_can_upload() or p_hash !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
 insert into public.report_nodes(owner_id,digest,label) values(auth.uid(),decode(p_hash,'hex'),left(p_label,60))
 on conflict(digest) do update set label=excluded.label where report_nodes.owner_id=auth.uid();
 return found;
end;
$$;

create function public.report_alert(msg text) returns void language plpgsql security definer set search_path='' as $$
declare ref uuid; secret text;
begin
 insert into public.report_alerts(body) values(msg) returning id into ref;
 select decrypted_secret into secret from vault.decrypted_secrets where name='mobile_violation_notifier_secret' limit 1;
 perform net.http_post(url:='https://bgphllmzmlwurfnbagho.supabase.co/functions/v1/reports-push',
 headers:=jsonb_build_object('Content-Type','application/json','x-mobile-notifier-secret',secret),
 body:=jsonb_build_object('id',ref),timeout_milliseconds:=15000);
end;
$$;

create function public.report_ping(p_key text,p_stats jsonb,p_errors jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare n public.report_nodes; added integer; msg text;
begin
 if length(p_key)<>64 or length(p_stats::text)>4096 or jsonb_array_length(p_errors)>100 then return false; end if;
 select * into n from public.report_nodes where digest=sha256(decode(p_key,'hex')) for update;
 if not found or not exists(select from public.users where auth_uid=n.owner_id and to_jsonb(accesses)?'mobile_app') then return false; end if;
 insert into public.report_faults(node,event,happened,message)
 select n.id,e.id,e.ts,left(e.msg,350) from jsonb_to_recordset(p_errors) e(id uuid,ts timestamptz,msg text) on conflict do nothing;
 get diagnostics added=row_count;
 if n.offline then msg:='Связь восстановлена. '; end if;
 if p_stats->>'ac'='0' and (n.stats->>'ac') is distinct from '0' then msg:=concat(msg,'Нет сетевого питания. ');
 elsif p_stats->>'ac'='1' and n.stats->>'ac'='0' then msg:=concat(msg,'Питание восстановлено. '); end if;
 if added>0 and (n.warned is null or n.warned<now()-interval '10 minutes') then
 msg:=concat(msg,'Ошибок: ',added,'. Проверьте журнал.');
 n.warned:=now();
 end if;
 if msg is not null then perform public.report_alert(n.label||' · '||msg); end if;
 update public.report_nodes set seen=now(),offline=false,stats=p_stats,warned=n.warned where id=n.id;
 return true;
end;
$$;

create function public.report_watch() returns void language plpgsql security definer set search_path='' as $$
declare n record;
begin
 for n in update public.report_nodes set offline=true where not offline and seen<now()-interval '4 minutes' returning label loop
 perform public.report_alert(n.label||' · Нет связи более 4 минут. Проверьте питание, сеть и службу мониторинга.');
 end loop;
 delete from public.report_alerts where created_at<now()-interval '7 days';
end;
$$;
select cron.schedule('reports-offline','* * * * *','select public.report_watch()');

create function public.report_devices(p_enabled boolean default null,p_before bigint default null) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.users where auth_uid=auth.uid() and to_jsonb(accesses)?&array['mobile_app','mobile_server_auth']) then raise insufficient_privilege; end if;
 if p_enabled then insert into public.report_subscribers values(auth.uid()) on conflict do nothing;
 elsif p_enabled=false then delete from public.report_subscribers where uid=auth.uid(); end if;
 return jsonb_build_object('enabled',exists(select from public.report_subscribers where uid=auth.uid()),
 'screens',(select jsonb_agg(jsonb_build_object('name',left(challenge::text,6),'seen',last_seen,'expires',expires_at) order by expires_at desc)
 from public.display_hub_devices where approved_by=auth.uid() and expires_at>now()),
 'servers',(select jsonb_agg(jsonb_build_object('name',label,'seen',seen,'offline',offline,'stats',stats) order by seen desc) from public.report_nodes),
 'errors',(select jsonb_agg(x order by seq desc) from (select f.seq,f.happened,f.message,n.label from public.report_faults f join public.report_nodes n on n.id=f.node where p_before is null or f.seq<p_before order by f.seq desc limit 50)x));
end;
$$;
revoke all on function public.report_devices(boolean,bigint),public.report_register(text,text),public.report_ping(text,jsonb,jsonb),public.report_alert(text),public.report_watch() from public,anon,authenticated;
grant execute on function public.report_devices(boolean,bigint),public.report_register(text,text) to authenticated;
grant execute on function public.report_ping(text,jsonb,jsonb) to anon,authenticated;
create or replace function public.hub_read(p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare device public.display_hub_devices;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into device from public.display_hub_devices where key_hash=sha256(decode(p_key,'hex')) and expires_at>now();
  if not found then return null; end if;
  if device.approved_by is null then return '{"pending":true}'::jsonb; end if;
  if not exists (select from public.users where auth_uid=device.approved_by
      and to_jsonb(accesses) ? 'mobile_app') then return null; end if;
  update public.display_hub_devices set last_seen=now() where challenge=device.challenge;
  return jsonb_build_object('remaining',extract(epoch from device.expires_at-now()),'board',public.hub_private_board());
end;
$$;
notify pgrst,'reload schema'; commit;
