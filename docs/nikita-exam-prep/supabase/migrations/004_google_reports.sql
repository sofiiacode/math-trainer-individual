-- ДЗ №3. Журнал создания персональных Google Docs.
-- Выполнить один раз в Supabase SQL Editor.
create table if not exists public.trainer_google_reports (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  status text not null default 'processing'
    check (status in ('processing','succeeded','failed')),
  document_url text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
alter table public.trainer_google_reports enable row level security;
revoke all on public.trainer_google_reports from anon, authenticated;
grant select on public.trainer_google_reports to authenticated;
drop policy if exists trainer_google_reports_read_own on public.trainer_google_reports;
create policy trainer_google_reports_read_own
  on public.trainer_google_reports for select to authenticated
  using (auth.uid() = user_id);
-- Изменение статуса выполняет только серверная функция с service_role.
