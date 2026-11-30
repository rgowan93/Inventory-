-- House Rips: set tier percentages, cheapest card in each tier most likely.
--  • Each pack stores the share of (non-jackpot) pulls for floor / mid / legendary,
--    in hundredths of a percent, totalling 10000 (default 65% / 32% / 3%).
--  • A tier with nothing in stock is skipped; the others share its part in proportion.
--  • Inside every tier (jackpots included) a card's weight is floor(1e12 / value), so the
--    cheapest is the most likely. Quantity is stock only and never changes the odds.
--  • Pulls now use three rolls from the seed digest: jackpot?, tier (or which jackpot), card.
--  • The pack is re-priced when a card runs out or comes back into stock.
-- Mirrors house-of-cards/rips-math.js exactly (integer math).

alter table public.rips_games add column if not exists share_floor int not null default 6500;
alter table public.rips_games add column if not exists share_mid int not null default 3200;
alter table public.rips_games add column if not exists share_leg int not null default 300;

create or replace function public.rips_w(p_value int) returns numeric language sql immutable as
$$ select div(1000000000000::numeric, greatest(1, p_value)::numeric) $$;

create or replace function public.rips_reprice(p_game bigint) returns int language plpgsql security definer set search_path = public as $$
declare g public.rips_games; r record;
  wf numeric := 0; wvf numeric := 0; wm numeric := 0; wvm numeric := 0; wl numeric := 0; wvl numeric := 0; wg numeric := 0; wvg numeric := 0;
  sf numeric; sm numeric; sl numeric; sact numeric; xf numeric; xm numeric; xl numeric; d numeric; ev numeric; v_r numeric; v_h numeric; v_num numeric; v_den numeric; v_price numeric;
begin
  select * into g from public.rips_games where id = p_game;
  if not found then return 0; end if;
  for r in select tier, sum(public.rips_w(value_cents)) as w, sum(public.rips_w(value_cents) * value_cents) as wv
             from public.rips_cards where game_id = p_game and not deleted and qty > 0 group by tier loop
    if r.tier = 'floor' then wf := r.w; wvf := r.wv; elsif r.tier = 'mid' then wm := r.w; wvm := r.wv;
    elsif r.tier = 'legendary' then wl := r.w; wvl := r.wv; else wg := r.w; wvg := r.wv; end if;
  end loop;
  sf := case when wf > 0 then greatest(0, g.share_floor) else 0 end;
  sm := case when wm > 0 then greatest(0, g.share_mid) else 0 end;
  sl := case when wl > 0 then greatest(0, g.share_leg) else 0 end;
  sact := sf + sm + sl;
  v_h := least(95, greatest(0, g.house_pct));
  if sact <= 0 then v_price := 0;
  else
    xf := case when sf > 0 then wf else 1 end; xm := case when sm > 0 then wm else 1 end; xl := case when sl > 0 then wl else 1 end;
    d := sact * xf * xm * xl;
    ev := sf * wvf * xm * xl + sm * wvm * xf * xl + sl * wvl * xf * xm;        -- expected non-jackpot value = ev / d
    v_r := case when wg > 0 then least(500, greatest(1, g.rate_pcm)) else 0 end;
    if wg <= 0 then wg := 1; wvg := 0; end if;
    v_num := (100000 - v_r) * ev * wg + v_r * wvg * d;
    v_den := 100000 * d * wg * (100 - v_h);
    v_price := greatest(1, div(v_num * 100 + v_den - 1, v_den));               -- exact round-up
  end if;
  update public.rips_games set price_cents = v_price::int where id = p_game;
  return v_price::int;
end $$;

-- re-price after stock changed during play; a pack that just sold out keeps its last price
-- (so it still shows to customers as sold out instead of vanishing)
create or replace function public.rips_reprice_stock(p_game bigint) returns void language plpgsql security definer set search_path = public as $$
declare v_old int; v_new int;
begin
  select price_cents into v_old from public.rips_games where id = p_game;
  v_new := public.rips_reprice(p_game);
  if v_new = 0 and coalesce(v_old, 0) > 0 then update public.rips_games set price_cents = v_old where id = p_game; end if;
end $$;

create or replace function public.rips_buy(p_token text, p_game bigint, p_qty int, p_client_seed text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; g public.rips_games; v_seed text;
  v_done int := 0; v_out jsonb := '[]'::jsonb; v_nonce bigint; v_hex text; v_r1 numeric; v_r2 numeric; v_r3 numeric; v_ppb int;
  wf numeric; wm numeric; wl numeric; wg numeric; sf numeric; sm numeric; sl numeric; sact numeric;
  v_tier text; v_tw numeric; v_idx numeric; v_acc numeric; k public.rips_cards; v_pick public.rips_cards; p public.rips_pulls;
  v_two52 numeric := 4503599627370496; v_bal bigint; v_left int; v_reprice boolean := false;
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
    select coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'floor'), 0), coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'mid'), 0),
           coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'legendary'), 0), coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'grand'), 0)
      into wf, wm, wl, wg
      from public.rips_cards where game_id = g.id and not deleted and qty > 0;
    sf := case when wf > 0 then greatest(0, g.share_floor) else 0 end;
    sm := case when wm > 0 then greatest(0, g.share_mid) else 0 end;
    sl := case when wl > 0 then greatest(0, g.share_leg) else 0 end;
    sact := sf + sm + sl;
    exit when sact <= 0;                                  -- sold out: never a jackpot-only pool
    if c.is_test then g.test_nonce := g.test_nonce + 1; v_nonce := g.test_nonce;
    else g.nonce := g.nonce + 1; v_nonce := g.nonce; end if;
    v_hex := encode(extensions.hmac((case when c.is_test then 'test:' else '' end) || v_seed || ':' || v_nonce, g.server_seed, 'sha256'), 'hex');
    v_r1 := public.rips_hex52(substr(v_hex, 1, 13)); v_r2 := public.rips_hex52(substr(v_hex, 14, 13)); v_r3 := public.rips_hex52(substr(v_hex, 27, 13));
    v_ppb := public.rips_grail_ppb(g);
    if wg > 0 and (v_r1 * 1000000000 < v_ppb::numeric * v_two52) then
      v_tier := 'grand'; v_tw := wg; v_idx := div(v_r2 * wg, v_two52);          -- roll 2 chooses which jackpot
    else
      v_idx := div(v_r2 * sact, v_two52);                                        -- roll 2 chooses the tier
      if sf > 0 and v_idx < sf then v_tier := 'floor'; v_tw := wf;
      elsif sm > 0 and v_idx < sf + sm then v_tier := 'mid'; v_tw := wm;
      else v_tier := case when sl > 0 then 'legendary' when sm > 0 then 'mid' else 'floor' end; v_tw := case when sl > 0 then wl when sm > 0 then wm else wf end; end if;
      v_idx := div(v_r3 * v_tw, v_two52);                                        -- roll 3 chooses the card
    end if;
    v_acc := 0; v_pick := null;
    for k in select * from public.rips_cards where game_id = g.id and not deleted and qty > 0 and tier = v_tier order by id loop
      v_acc := v_acc + public.rips_w(k.value_cents); v_pick := k; exit when v_idx < v_acc;   -- cheaper cards carry more weight
    end loop;
    insert into public.rips_pulls (game_id, customer_id, card_id, card_name, photo_url, tier, price_cents, value_cents, buyback_cents, is_test,
                                   nonce, client_seed, roll_hex, grail_ppb, seed_hash)
      values (g.id, v_id, v_pick.id, v_pick.name, v_pick.photo_url, v_pick.tier, g.price_cents, v_pick.value_cents,
              floor(v_pick.value_cents * v_pick.buyback_pct / 100.0)::int, c.is_test, v_nonce, v_seed, v_hex, v_ppb, g.seed_hash)
      returning * into p;
    if not c.is_test then
      update public.rips_cards set qty = qty - 1 where id = v_pick.id returning qty into v_left;
      if v_left = 0 then v_reprice := true; end if;      -- a card just ran out: odds and price shift
      g.sales_cents := g.sales_cents + g.price_cents; g.payout_cents := g.payout_cents + v_pick.value_cents;   -- undecided = full value
    end if;
    v_out := v_out || public.rips_pull_json(p);
    v_done := v_done + 1;
  end loop;

  if v_done = 0 then return jsonb_build_object('ok', false, 'error', 'This pack is sold out right now.'); end if;
  update public.rips_games set nonce = g.nonce, test_nonce = g.test_nonce, sales_cents = g.sales_cents, payout_cents = g.payout_cents where id = g.id;
  v_bal := public.rips_move(v_id, -(g.price_cents::bigint * v_done), 'buy', g.name || ' x' || v_done, null, null);
  if v_reprice then perform public.rips_reprice_stock(g.id); end if;
  select * into g from public.rips_games where id = g.id;
  return jsonb_build_object('ok', true, 'pulls', v_out, 'credits_cents', v_bal, 'bought', v_done, 'game', public.rips_game_json(g, false));
end $$;

create or replace function public.rips_decide(p_token text, p_pull bigint, p_choice text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); p public.rips_pulls; v_bal bigint; v_q int;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_choice not in ('sell','keep') then return jsonb_build_object('ok', false, 'error', 'Bad choice.'); end if;
  perform 1 from public.rips_customers where id = v_id for update;
  select * into p from public.rips_pulls where id = p_pull and customer_id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pull not found.'); end if;
  select credits_cents into v_bal from public.rips_customers where id = v_id;
  if p.decision = 'sold' or (p.decision = 'kept' and p_choice = 'keep') then
    return jsonb_build_object('ok', true, 'already', true, 'decision', p.decision, 'credits_cents', v_bal); end if;
  if p_choice = 'sell' then
    if p.delivered_at is not null then return jsonb_build_object('ok', false, 'error', 'This card was already handed to you.'); end if;
    if p.redeem_at is not null then return jsonb_build_object('ok', false, 'error', 'Cancel the redeem request first.'); end if;
    update public.rips_pulls set decision = 'sold', decided_at = now() where id = p.id;
    if not p.is_test then
      perform 1 from public.rips_games where id = p.game_id for update;
      update public.rips_games set payout_cents = payout_cents - (p.value_cents - p.buyback_cents) where id = p.game_id;
      update public.rips_cards set qty = qty + 1 where id = p.card_id returning qty into v_q;      -- back into this pack's inventory
      if v_q = 1 then perform public.rips_reprice_stock(p.game_id); end if;                              -- it was out of stock: odds and price shift back
    end if;
    if p.buyback_cents > 0 then v_bal := public.rips_move(v_id, p.buyback_cents, 'buyback', p.card_name, null, null); end if;
    return jsonb_build_object('ok', true, 'decision', 'sold', 'credits_cents', v_bal);
  end if;
  update public.rips_pulls set decision = 'kept', decided_at = now() where id = p.id;
  return jsonb_build_object('ok', true, 'decision', 'kept', 'credits_cents', v_bal);
end $$;

create or replace function public.rips_game_json(g public.rips_games, p_staff boolean) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_cards jsonb; v_since jsonb; v_opened bigint; v jsonb;
begin
  select coalesce(jsonb_agg(
           jsonb_build_object('id', c.id, 'name', c.name, 'photo_url', c.photo_url, 'value_cents', c.value_cents, 'tier', c.tier, 'qty', c.qty)
           || case when p_staff then jsonb_build_object('buyback_pct', c.buyback_pct, 'buyback_cents', floor(c.value_cents * c.buyback_pct / 100.0)::int) else '{}'::jsonb end
           order by c.value_cents desc, c.id), '[]'::jsonb)
    into v_cards from public.rips_cards c where c.game_id = g.id and not c.deleted;
  select count(*) into v_opened from public.rips_pulls where game_id = g.id and not is_test;
  select jsonb_object_agg(t.tier, (select count(*) from public.rips_pulls p where p.game_id = g.id and not p.is_test
           and p.id > coalesce((select max(id) from public.rips_pulls q where q.game_id = g.id and not q.is_test and q.tier = t.tier), 0)))
    into v_since from (values ('floor'),('mid'),('legendary'),('grand')) as t(tier);
  v := jsonb_build_object('id', g.id, 'name', g.name, 'art_url', g.art_url, 'art_style', g.art_style, 'category_id', g.category_id, 'price_cents', g.price_cents,
         'status', g.status, 'reveals', to_jsonb(g.reveals), 'cards', v_cards, 'grail_ppb', public.rips_grail_ppb(g),
         'shares', jsonb_build_object('floor', g.share_floor, 'mid', g.share_mid, 'legendary', g.share_leg),
         'since', v_since, 'opened', v_opened, 'seed_hash', g.seed_hash);
  if p_staff then
    v := v || jsonb_build_object('house_pct', g.house_pct, 'rate_pcm', g.rate_pcm, 'sales_cents', g.sales_cents, 'payout_cents', g.payout_cents,
           'surplus_cents', public.rips_surplus(g), 'nonce', g.nonce);
  end if;
  return v;
end $$;

-- shared check: {"floor":6500,"mid":3200,"legendary":300} must be whole, >= 0 and total 10000
create or replace function public.rips_shares_ok(p jsonb) returns boolean language sql immutable as
$$ select p is not null and jsonb_typeof(p) = 'object'
      and coalesce((p->>'floor')::int, -1) >= 0 and coalesce((p->>'mid')::int, -1) >= 0 and coalesce((p->>'legendary')::int, -1) >= 0
      and (p->>'floor')::int + (p->>'mid')::int + (p->>'legendary')::int = 10000 $$;

create or replace function public.rips_staff_game_save(p_user text, p_pass text, p_game jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := nullif(p_game->>'id','')::bigint; v_name text := trim(coalesce(p_game->>'name','')); v_seed text; g public.rips_games;
  v_status text := coalesce(p_game->>'status','draft'); v_rev text[]; v_style text := p_game->>'art_style'; v_sh jsonb := p_game->'shares';
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter a pack name.'); end if;
  if v_status not in ('draft','live','paused') then return jsonb_build_object('ok', false, 'error', 'Bad status.'); end if;
  if v_style is not null and v_style not in ('chest-gold','chest-red','chest-blue','chest-purple','chest-green','chest-dark','slab') then v_style := null; end if;
  if v_sh is not null and jsonb_typeof(v_sh) <> 'null' and not public.rips_shares_ok(v_sh) then return jsonb_build_object('ok', false, 'error', 'The tier percentages must add up to 100.'); end if;
  if v_sh is not null and jsonb_typeof(v_sh) = 'null' then v_sh := null; end if;
  select coalesce(array_agg(x), array[]::text[]) into v_rev from jsonb_array_elements_text(coalesce(p_game->'reveals','[]'::jsonb)) x where x in ('reel','wheel','pick','vault');
  if array_length(v_rev, 1) is null then v_rev := array['reel','wheel','pick','vault']; end if;
  if v_id is null then
    v_seed := encode(extensions.gen_random_bytes(32), 'hex');
    insert into public.rips_games (category_id, name, art_url, art_style, house_pct, rate_pcm, status, reveals, server_seed, seed_hash, created_by)
      values (nullif(p_game->>'category_id','')::bigint, v_name, coalesce(p_game->>'art_url',''), coalesce(v_style, 'chest-gold'),
              least(95, greatest(0, coalesce((p_game->>'house_pct')::int, 50))), least(500, greatest(1, coalesce((p_game->>'rate_pcm')::int, 200))),
              'draft', v_rev, v_seed, public.rips_sha(v_seed), lower(trim(p_user))) returning id into v_id;
  else
    perform 1 from public.rips_games where id = v_id and not deleted for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
    update public.rips_games set category_id = nullif(p_game->>'category_id','')::bigint, name = v_name, art_url = coalesce(p_game->>'art_url', art_url),
           art_style = coalesce(v_style, art_style),
           house_pct = least(95, greatest(0, coalesce((p_game->>'house_pct')::int, house_pct))),
           rate_pcm = least(500, greatest(1, coalesce((p_game->>'rate_pcm')::int, rate_pcm))), reveals = v_rev where id = v_id;
  end if;
  if v_sh is not null then
    update public.rips_games set share_floor = (v_sh->>'floor')::int, share_mid = (v_sh->>'mid')::int, share_leg = (v_sh->>'legendary')::int where id = v_id;
  end if;
  perform public.rips_reprice(v_id);
  select * into g from public.rips_games where id = v_id;
  if v_status = 'live' then
    if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'Add at least one non-jackpot card (in a tier with a percentage) before going live.', 'game', public.rips_game_json(g, true)); end if;
    if g.art_url = '' then return jsonb_build_object('ok', false, 'error', 'Add pack art before going live.', 'game', public.rips_game_json(g, true)); end if;
  end if;
  update public.rips_games set status = v_status where id = v_id returning * into g;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

-- pack planner: tiers + stock for the listed cards, jackpot funding rate and tier percentages in one step
drop function if exists public.rips_staff_plan_apply(text, text, bigint, jsonb, int);
create or replace function public.rips_staff_plan_apply(p_user text, p_pass text, p_game bigint, p_cards jsonb, p_rate_pcm int, p_shares jsonb default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare g public.rips_games; v jsonb; v_q int; v_t text;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.rips_games where id = p_game and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' then return jsonb_build_object('ok', false, 'error', 'Bad plan.'); end if;
  if p_shares is not null and not public.rips_shares_ok(p_shares) then return jsonb_build_object('ok', false, 'error', 'The tier percentages must add up to 100.'); end if;
  for v in select * from jsonb_array_elements(p_cards) loop
    v_q := (v->>'qty')::int; v_t := v->>'tier';
    if v_q is null or v_q < 0 or v_q > 100000 then return jsonb_build_object('ok', false, 'error', 'Bad quantity.'); end if;
    if v_t not in ('floor','mid','legendary','grand') then return jsonb_build_object('ok', false, 'error', 'Bad tier.'); end if;
  end loop;
  for v in select * from jsonb_array_elements(p_cards) loop
    update public.rips_cards set tier = v->>'tier', qty = (v->>'qty')::int where id = (v->>'id')::bigint and game_id = p_game and not deleted;
  end loop;
  if p_rate_pcm is not null then update public.rips_games set rate_pcm = least(500, greatest(1, p_rate_pcm)) where id = p_game; end if;
  if p_shares is not null then
    update public.rips_games set share_floor = (p_shares->>'floor')::int, share_mid = (p_shares->>'mid')::int, share_leg = (p_shares->>'legendary')::int where id = p_game;
  end if;
  perform public.rips_reprice(p_game);
  select * into g from public.rips_games where id = p_game;
  if g.price_cents <= 0 and g.status = 'live' then update public.rips_games set status = 'paused' where id = p_game returning * into g; end if;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

revoke all on function public.rips_w(int) from public, anon, authenticated;
revoke all on function public.rips_reprice_stock(bigint) from public, anon, authenticated;
revoke all on function public.rips_shares_ok(jsonb) from public, anon, authenticated;
revoke all on function public.rips_staff_plan_apply(text, text, bigint, jsonb, int, jsonb) from public;
grant execute on function public.rips_staff_plan_apply(text, text, bigint, jsonb, int, jsonb) to anon, authenticated;

-- re-price every existing pack under the new rules
do $$ declare r record; begin for r in select id from public.rips_games where not deleted loop perform public.rips_reprice(r.id); end loop; end $$;
