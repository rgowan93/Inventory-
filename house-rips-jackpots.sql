-- House Rips: several jackpots per pack, pricier ones rarer; pack planner apply.
--  • When the jackpot hits, WHICH jackpot card is weighted by 1 / value, so a card worth
--    twice as much is half as likely. Each copy's weight = floor(1e12 / value in cents).
--  • Pack price uses the weighted-average jackpot value. (One jackpot = same as before.)
--  • rips_staff_plan_apply: set tier + quantity for many cards and the grail rate at once.
-- Mirrors house-of-cards/rips-math.js exactly (integer math).

create or replace function public.rips_reprice(p_game bigint) returns int language plpgsql security definer set search_path = public as $$
declare g public.rips_games; v_n numeric; v_vsum numeric; v_gq numeric; v_w numeric; v_wv numeric; v_r numeric; v_h numeric; v_price numeric; v_num numeric; v_den numeric;
begin
  select * into g from public.rips_games where id = p_game;
  if not found then return 0; end if;
  select coalesce(sum(qty) filter (where tier <> 'grand'),0), coalesce(sum(qty::numeric * value_cents) filter (where tier <> 'grand'),0),
         coalesce(sum(qty) filter (where tier = 'grand'),0),
         coalesce(sum(qty::numeric * div(1000000000000::numeric, greatest(1, value_cents)::numeric)) filter (where tier = 'grand'),0),
         coalesce(sum(qty::numeric * div(1000000000000::numeric, greatest(1, value_cents)::numeric) * value_cents) filter (where tier = 'grand'),0)
    into v_n, v_vsum, v_gq, v_w, v_wv
    from public.rips_cards where game_id = p_game and not deleted and qty > 0;
  v_h := least(95, greatest(0, g.house_pct));
  if v_n <= 0 then v_price := 0;
  else
    v_r := case when v_gq > 0 then least(500, greatest(1, g.rate_pcm)) else 0 end;
    if v_gq <= 0 then v_w := 1; v_wv := 0; end if;
    v_num := (100000 - v_r) * v_vsum * v_w + v_r * v_wv * v_n;
    v_den := 100000 * v_n * v_w * (100 - v_h);
    v_price := greatest(1, div(v_num * 100 + v_den - 1, v_den));       -- exact round-up
  end if;
  update public.rips_games set price_cents = v_price::int where id = p_game;
  return v_price::int;
end $$;

create or replace function public.rips_buy(p_token text, p_game bigint, p_qty int, p_client_seed text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; g public.rips_games; v_seed text;
  v_done int := 0; v_out jsonb := '[]'::jsonb; v_n bigint; v_gq bigint; v_gw numeric; v_nonce bigint; v_hex text; v_r1 numeric; v_r2 numeric; v_ppb int;
  v_grail boolean; v_idx numeric; v_acc numeric; k public.rips_cards; v_pick public.rips_cards; p public.rips_pulls; v_two52 numeric := 4503599627370496; v_bal bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_qty is null or p_qty < 1 or p_qty > 10 then return jsonb_build_object('ok', false, 'error', 'Choose 1 to 10 packs.'); end if;
  v_seed := left(regexp_replace(coalesce(p_client_seed,''), '[^A-Za-z0-9_-]', '', 'g'), 40);
  if v_seed = '' then v_seed := 'houserips'; end if;
  select * into c from public.rips_customers where id = v_id for update;
  select * into g from public.rips_games where id = p_game and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  if g.status <> 'live' and not c.is_test then return jsonb_build_object('ok', false, 'error', 'This pack is not available right now.'); end if;
  if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'This pack is not priced yet.'); end if;
  if c.credits_cents < g.price_cents::bigint * p_qty then return jsonb_build_object('ok', false, 'error', 'Not enough credits.'); end if;

  for i in 1..p_qty loop
    select coalesce(sum(qty) filter (where tier <> 'grand'),0), coalesce(sum(qty) filter (where tier = 'grand'),0),
           coalesce(sum(qty::numeric * div(1000000000000::numeric, greatest(1, value_cents)::numeric)) filter (where tier = 'grand'),0)
      into v_n, v_gq, v_gw
      from public.rips_cards where game_id = g.id and not deleted and qty > 0;
    exit when v_n <= 0;                                   -- sold out: never a grail-only pool
    if c.is_test then g.test_nonce := g.test_nonce + 1; v_nonce := g.test_nonce;
    else g.nonce := g.nonce + 1; v_nonce := g.nonce; end if;
    v_hex := encode(extensions.hmac((case when c.is_test then 'test:' else '' end) || v_seed || ':' || v_nonce, g.server_seed, 'sha256'), 'hex');
    v_r1 := public.rips_hex52(substr(v_hex, 1, 13)); v_r2 := public.rips_hex52(substr(v_hex, 14, 13));
    v_ppb := public.rips_grail_ppb(g);
    v_grail := v_gq > 0 and (v_r1 * 1000000000 < v_ppb::numeric * v_two52);
    v_acc := 0; v_pick := null;
    if v_grail then
      v_idx := div(v_r2 * v_gw, v_two52);                 -- pricier jackpots carry less weight
      for k in select * from public.rips_cards where game_id = g.id and not deleted and qty > 0 and tier = 'grand' order by id loop
        v_acc := v_acc + k.qty::numeric * div(1000000000000::numeric, greatest(1, k.value_cents)::numeric); v_pick := k; exit when v_idx < v_acc;
      end loop;
    else
      v_idx := div(v_r2 * v_n, v_two52);
      for k in select * from public.rips_cards where game_id = g.id and not deleted and qty > 0 and tier <> 'grand' order by id loop
        v_acc := v_acc + k.qty; v_pick := k; exit when v_idx < v_acc;
      end loop;
    end if;
    insert into public.rips_pulls (game_id, customer_id, card_id, card_name, photo_url, tier, price_cents, value_cents, buyback_cents, is_test,
                                   nonce, client_seed, roll_hex, grail_ppb, seed_hash)
      values (g.id, v_id, v_pick.id, v_pick.name, v_pick.photo_url, v_pick.tier, g.price_cents, v_pick.value_cents,
              floor(v_pick.value_cents * v_pick.buyback_pct / 100.0)::int, c.is_test, v_nonce, v_seed, v_hex, v_ppb, g.seed_hash)
      returning * into p;
    if not c.is_test then
      update public.rips_cards set qty = qty - 1 where id = v_pick.id;
      g.sales_cents := g.sales_cents + g.price_cents; g.payout_cents := g.payout_cents + v_pick.value_cents;   -- undecided = full value
    end if;
    v_out := v_out || public.rips_pull_json(p);
    v_done := v_done + 1;
  end loop;

  if v_done = 0 then return jsonb_build_object('ok', false, 'error', 'This pack is sold out right now.'); end if;
  update public.rips_games set nonce = g.nonce, test_nonce = g.test_nonce, sales_cents = g.sales_cents, payout_cents = g.payout_cents where id = g.id;
  v_bal := public.rips_move(v_id, -(g.price_cents::bigint * v_done), 'buy', g.name || ' x' || v_done, null, null);
  select * into g from public.rips_games where id = g.id;
  return jsonb_build_object('ok', true, 'pulls', v_out, 'credits_cents', v_bal, 'bought', v_done, 'game', public.rips_game_json(g, false));
end $$;

-- pack planner: set tier + quantity for the listed cards and the grail funding rate, then re-price
create or replace function public.rips_staff_plan_apply(p_user text, p_pass text, p_game bigint, p_cards jsonb, p_rate_pcm int) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare g public.rips_games; v jsonb; v_q int; v_t text;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.rips_games where id = p_game and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' then return jsonb_build_object('ok', false, 'error', 'Bad plan.'); end if;
  for v in select * from jsonb_array_elements(p_cards) loop
    v_q := (v->>'qty')::int; v_t := v->>'tier';
    if v_q is null or v_q < 0 or v_q > 100000 then return jsonb_build_object('ok', false, 'error', 'Bad quantity.'); end if;
    if v_t not in ('floor','mid','legendary','grand') then return jsonb_build_object('ok', false, 'error', 'Bad tier.'); end if;
  end loop;
  for v in select * from jsonb_array_elements(p_cards) loop
    update public.rips_cards set tier = v->>'tier', qty = (v->>'qty')::int where id = (v->>'id')::bigint and game_id = p_game and not deleted;
  end loop;
  if p_rate_pcm is not null then update public.rips_games set rate_pcm = least(500, greatest(1, p_rate_pcm)) where id = p_game; end if;
  perform public.rips_reprice(p_game);
  select * into g from public.rips_games where id = p_game;
  if g.price_cents <= 0 and g.status = 'live' then update public.rips_games set status = 'paused' where id = p_game returning * into g; end if;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

revoke all on function public.rips_staff_plan_apply(text, text, bigint, jsonb, int) from public;
grant execute on function public.rips_staff_plan_apply(text, text, bigint, jsonb, int) to anon, authenticated;

-- re-price every existing pack with the new jackpot math (single-jackpot packs do not change)
do $$ declare r record; begin for r in select id from public.rips_games where not deleted loop perform public.rips_reprice(r.id); end loop; end $$;
