-- Доработка: напоминания во ВКонтакте.
-- Таблицы закрыты RLS без политик: читать и менять их могут только Edge Functions
-- (service_role). Из браузера напрямую к ним доступа нет.
-- Храним минимум данных: числовой ID пользователя ВК и настройки расписания.

create table if not exists public.vk_reminders (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  vk_user_id         bigint,
  link_code          text unique,
  link_code_expires  timestamptz,
  linked_at          timestamptz,
  enabled            boolean     not null default true,
  days               smallint[]  not null default '{1,2,3,4,5}',
  remind_time        time        not null default '18:00',
  timezone           text        not null default 'Europe/Moscow',
  only_if_idle       boolean     not null default true,
  last_sent_on       date,
  updated_at         timestamptz not null default now(),
  constraint vk_reminders_days_check check (days <@ array[1,2,3,4,5,6,7]::smallint[])
);

-- Журнал отправок: доказательство успешного запуска, ошибок и повторов для отчёта.
create table if not exists public.vk_reminder_log (
  id          bigint generated always as identity primary key,
  user_id     uuid references auth.users(id) on delete cascade,
  kind        text        not null,          -- reminder | test | link
  status      text        not null,          -- sent | failed | skipped
  local_date  date,
  vk_error    text,
  created_at  timestamptz not null default now()
);

create index if not exists vk_reminder_log_user_idx on public.vk_reminder_log (user_id, created_at desc);

alter table public.vk_reminders    enable row level security;
alter table public.vk_reminder_log enable row level security;
revoke all on public.vk_reminders, public.vk_reminder_log from anon, authenticated;
