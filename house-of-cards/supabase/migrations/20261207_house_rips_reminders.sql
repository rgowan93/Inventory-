-- House Rips: day-30 email reminder for stored cards.
--  • each stored card remembers when its reminder email went out (never emailed twice)
--  • the rips-reminders Edge Function reads who is due and marks cards once the email is sent
--  • a daily job calls that function

alter table public.rips_pulls add column if not exists reminded_at timestamptz;

-- Edge Function only: customers with an email whose stored cards have passed 30 days and have not been reminded
create or replace function public.rips_reminders_due() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object('customer_id', c.id, 'name', c.name, 'email', c.email,
             'cards', jsonb_agg(jsonb_build_object('id', p.id, 'name', p.card_name, 'value_cents', p.value_cents, 'buyback_cents', p.buyback_cents,
                                                   'sell_on', p.decided_at + interval '37 days') order by p.decided_at, p.id)) as x
      from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id
     where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is null and p.reminded_at is null and not p.is_test
       and p.decided_at < now() - interval '30 days' and p.decided_at > now() - interval '37 days'
       and c.email is not null and not c.is_test
     group by c.id, c.name, c.email
     limit 200) q
$$;

create or replace function public.rips_reminders_mark(p_ids bigint[]) returns void language sql security definer set search_path = public as
$$ update public.rips_pulls set reminded_at = now() where id = any(p_ids) and reminded_at is null $$;

-- staff: how the reminders are going
create or replace function public.rips_staff_reminders(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  return jsonb_build_object('ok', true,
    'sent', (select count(*) from public.rips_pulls where reminded_at is not null),
    'waiting', (select count(*) from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is null
                 and p.reminded_at is null and not p.is_test and p.decided_at < now() - interval '30 days' and p.decided_at > now() - interval '37 days' and c.email is not null),
    'no_email', (select count(distinct c.id) from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id where p.decision = 'kept' and p.delivered_at is null and not p.is_test and c.email is null));
end $$;

revoke all on function public.rips_reminders_due() from public, anon, authenticated;
revoke all on function public.rips_reminders_mark(bigint[]) from public, anon, authenticated;
revoke all on function public.rips_staff_reminders(text, text) from public;
grant execute on function public.rips_staff_reminders(text, text) to anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.rips_reminders_due(), public.rips_reminders_mark(bigint[]) to service_role;
  end if;
end $$;

-- once a day (about 10am Central) ask the Edge Function to send whatever is due
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'rips-reminders';
    perform cron.schedule('rips-reminders', '7 15 * * *',
      $job$select net.http_post(url := 'https://wbgtchvyuhwnhbzsumpn.supabase.co/functions/v1/rips-reminders', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb)$job$);
  end if;
end $$;
