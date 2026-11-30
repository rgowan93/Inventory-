-- House Rips: a stored card not sold or requested for pickup within 37 days
-- (30 days stored + 7 days to choose) is sold back automatically for credits.
-- Cards the customer has asked to pick up are never auto-sold.
-- Runs every hour (pg_cron) and also whenever the customer opens the app.

create or replace function public.rips_auto_sell(p_customer bigint default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.rips_pulls; v_n int := 0; v_sum bigint := 0; v_q int;
begin
  for p in select * from public.rips_pulls
            where decision = 'kept' and delivered_at is null and redeem_at is null and decided_at < now() - interval '37 days'
              and (p_customer is null or customer_id = p_customer)
            order by id for update skip locked loop
    perform 1 from public.rips_customers where id = p.customer_id for update;
    update public.rips_pulls set decision = 'sold', decided_at = now() where id = p.id;
    if not p.is_test then
      perform 1 from public.rips_games where id = p.game_id for update;
      update public.rips_games set payout_cents = payout_cents - (p.value_cents - p.buyback_cents) where id = p.game_id;
      update public.rips_cards set qty = qty + 1 where id = p.card_id returning qty into v_q;
      if v_q = 1 then perform public.rips_reprice_stock(p.game_id); end if;
    end if;
    if p.buyback_cents > 0 then perform public.rips_move(p.customer_id, p.buyback_cents, 'buyback', 'Auto-sold after 37 days: ' || coalesce(nullif(p.card_name,''), 'card'), null, null); end if;
    v_n := v_n + 1; v_sum := v_sum + p.buyback_cents;
  end loop;
  return jsonb_build_object('sold', v_n, 'credits_cents', v_sum);
end $$;

-- customer app calls this when it opens, so the rule applies even if the hourly job is not running
create or replace function public.rips_auto_sell_mine(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token);
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  return jsonb_build_object('ok', true) || public.rips_auto_sell(v_id);
end $$;

revoke all on function public.rips_auto_sell(bigint) from public, anon, authenticated;
revoke all on function public.rips_auto_sell_mine(text) from public;
grant execute on function public.rips_auto_sell_mine(text) to anon, authenticated;

-- hourly sweep for everyone
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'rips-auto-sell';
    perform cron.schedule('rips-auto-sell', '17 * * * *', 'select public.rips_auto_sell()');
  end if;
end $$;
