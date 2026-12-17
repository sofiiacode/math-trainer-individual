-- Запуск рассылки напоминаний каждые 15 минут.
-- Перед выполнением:
--   1) Database → Extensions: включить pg_cron и pg_net.
--   2) Заменить ВСТАВЬ_CRON_SECRET на то же значение, что в секрете CRON_SECRET у Edge Functions.
-- Повторный запуск скрипта безопасен: задача с тем же именем перезаписывается.

select cron.schedule(
  'vk-reminders-tick',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://cphfaofvvothakoctjrg.supabase.co/functions/v1/vk-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'ВСТАВЬ_CRON_SECRET'),
    body    := '{"action":"tick"}'::jsonb
  );
  $$
);

-- Проверка: последние запуски задачи
-- select * from cron.job_run_details order by start_time desc limit 5;
-- Журнал отправок:
-- select created_at, kind, status, local_date, vk_error from public.vk_reminder_log order by created_at desc limit 20;
