create or replace function public.wms_set_extension_access(p_employee_id text, p_accesses text[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
    extension_codes constant text[] := array[
        'wms_ext_tasks','wms_ext_roles','wms_ext_shk_generator','wms_ext_search','wms_ext_history',
        'wms_ext_task_status','wms_ext_notifications','wms_ext_feed','wms_ext_shift'
    ];
begin
    if not public.wms_has_extension_access('wms_ext_roles') then
        raise exception 'Нет доступа к управлению ролями расширения.' using errcode = '42501';
    end if;
    if p_employee_id is null or p_employee_id !~ '^[0-9]{1,32}$'
      or p_accesses is null or not p_accesses <@ extension_codes then
        raise exception 'Некорректный ID или код доступа.' using errcode = '22023';
    end if;
    update public.users u
    set accesses = array(select unnest(coalesce(u.accesses, '{}'::text[])) except select unnest(extension_codes))
                   || array(select distinct unnest(p_accesses))
    where u.id::text = p_employee_id;
    if not found then
        raise exception 'Сотрудник не найден.' using errcode = 'P0002';
    end if;
end;
$$;
revoke all on function public.wms_set_extension_access(text, text[]) from public, anon;
grant execute on function public.wms_set_extension_access(text, text[]) to authenticated;
