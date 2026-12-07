begin;

create table if not exists public.wms_history_row_notes (
    id bigint generated always as identity primary key,
    shk text not null,
    row_key text not null,
    note text not null,
    author_id text not null,
    author_name text,
    created_at timestamptz not null default now()
);
create index if not exists wms_history_row_notes_shk_idx on public.wms_history_row_notes (shk, created_at desc, id desc);
alter table public.wms_history_row_notes enable row level security;
revoke all on table public.wms_history_row_notes from anon, authenticated;

create or replace function public.wms_extension_history_notes(
    p_shk text, p_row_key text default null, p_comment text default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    author record;
begin
    select u.id, u.fio into author from public.users u
    where u.auth_uid = auth.uid() and 'wms_ext_history' = any(u.accesses);
    if not found then
        raise exception 'Нет доступа к истории WMS+.' using errcode = '42501';
    end if;
    if p_shk is null or p_shk !~ '^[0-9]{6,32}$' then
        raise exception 'Некорректный ШК.' using errcode = '22023';
    end if;
    if p_row_key is not null or p_comment is not null then
        if p_row_key is null or char_length(p_row_key) not between 1 and 2000
            or p_comment is null or char_length(btrim(p_comment)) not between 1 and 2000 then
            raise exception 'Некорректный комментарий.' using errcode = '22023';
        end if;
        insert into public.wms_history_row_notes (shk, row_key, note, author_id, author_name)
        values (p_shk, p_row_key, btrim(p_comment), author.id, author.fio);
    end if;
    return (
        select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc, n.id desc), '[]'::jsonb)
        from (select id, row_key, note, author_id, author_name, created_at
              from public.wms_history_row_notes where shk = p_shk order by created_at desc, id desc limit 500) n
    );
end;
$$;
revoke all on function public.wms_extension_history_notes(text, text, text) from public, anon;
grant execute on function public.wms_extension_history_notes(text, text, text) to authenticated;

commit;
