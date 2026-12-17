-- Настройки интеграции ВК в таблице — запасной вариант, если нет прав на Secrets
-- Edge Functions. Таблица закрыта RLS без политик: читать её могут только
-- Edge Functions (service_role). Из браузера и по публичному ключу недоступна.
-- Если позже секреты будут заданы в Edge Functions → Secrets, функции возьмут их оттуда.

create table if not exists public.vk_config (
  key   text primary key,
  value text not null
);
alter table public.vk_config enable row level security;
revoke all on public.vk_config from anon, authenticated;

-- Замени значения в кавычках на свои и выполни.
insert into public.vk_config (key, value) values
  ('VK_CONFIRMATION', 'СТРОКА_ПОДТВЕРЖДЕНИЯ_ИЗ_CALLBACK_API'),
  ('VK_GROUP',        'club244302182'),
  ('VK_SECRET',       'ТВОЙ_СЕКРЕТНЫЙ_КЛЮЧ_ИЗ_CALLBACK_API'),
  ('VK_TOKEN',        'КЛЮЧ_ДОСТУПА_СООБЩЕСТВА'),
  ('CRON_SECRET',     'ЛЮБАЯ_ДЛИННАЯ_СЛУЧАЙНАЯ_СТРОКА')
on conflict (key) do update set value = excluded.value;
