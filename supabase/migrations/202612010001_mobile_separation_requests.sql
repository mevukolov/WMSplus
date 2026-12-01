-- Personal mobile requests for a review of a separation/write-off.
-- The requester can only create and inspect their own requests; operational
-- processing is intentionally left to the desktop/admin contour.

create table if not exists public.wms_mobile_separation_requests (
    id uuid primary key default gen_random_uuid(),
    auth_uid uuid not null references auth.users(id) on delete cascade,
    requester_employee_id text not null,
    requester_full_name text,
    executor_employee_id text not null check (executor_employee_id ~ '^[0-9]+$'),
    separation_date date not null,
    writeoff_amount numeric(14, 2) not null check (writeoff_amount >= 0),
    status text not null default 'Новое' check (status in ('Новое', 'В работе', 'Завершено', 'Отклонено')),
    created_at timestamptz not null default timezone('utc', now()),
    updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists wms_mobile_separation_requests_owner_created_idx
    on public.wms_mobile_separation_requests (auth_uid, created_at desc);

alter table public.wms_mobile_separation_requests enable row level security;
revoke all on public.wms_mobile_separation_requests from anon;
grant select, insert on public.wms_mobile_separation_requests to authenticated;

drop policy if exists wms_mobile_separation_requests_read_own on public.wms_mobile_separation_requests;
create policy wms_mobile_separation_requests_read_own
    on public.wms_mobile_separation_requests
    for select to authenticated
    using (auth_uid = auth.uid());

drop policy if exists wms_mobile_separation_requests_create_own on public.wms_mobile_separation_requests;
create policy wms_mobile_separation_requests_create_own
    on public.wms_mobile_separation_requests
    for insert to authenticated
    with check (auth_uid = auth.uid());

comment on table public.wms_mobile_separation_requests is
    'Заявки из мобильного раздела «Разделения». Пользователь видит только собственные обращения.';
