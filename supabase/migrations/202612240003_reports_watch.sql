begin;
alter table public.report_nodes add column stalled boolean not null default false;
create or replace function public.report_watch() returns void language plpgsql security definer set search_path='' as $$
declare n record;
begin
 for n in update public.report_nodes set offline=true where not offline and seen<now()-interval '4 minutes' returning label loop
 perform public.report_alert(n.label||' · Нет связи более 4 минут. Проверьте питание, сеть и службу мониторинга.');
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
commit;
