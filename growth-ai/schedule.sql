-- Run once only; the production cron job is already configured in Supabase.
select cron.schedule(
  'bilimdon-growth-discovery',
  '0 1,13 * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='bilimdon_project_url') || '/functions/v1/bilimdon-growth-ai',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-bilimdon-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='bilimdon_webhook_secret')
      ),
      body := '{"action":"discover"}'::jsonb,
      timeout_milliseconds := 120000
    );
  $job$
);
