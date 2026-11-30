-- House Rips: beta tester accounts, staff sign-in on the customer side (with demo mode),
-- gift credits (packs only), per-customer results for the staff leaderboard.
-- Safe to run more than once.
alter table public.rips_customers add column if not exists is_beta boolean not null default false;
alter table public.rips_customers add column if not exists is_staff boolean not null default false;
alter table public.rips_customers add column if not exists must_reset boolean not null default false;
alter table public.rips_customers add column if not exists demo boolean not null default false;
alter table public.rips_customers add column if not exists locked_cents bigint not null default 0;
alter table public.rips_pulls add column if not exists is_beta boolean not null default false;
alter table public.rips_pulls add column if not exists undone_at timestamptz;
alter table public.rips_settings add column if not exists beta_on boolean not null default false;
alter table public.rips_settings add column if not exists beta_code text;
update public.rips_settings set beta_code = upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8)) where id = 1 and beta_code is null;
create index if not exists rips_pulls_beta_idx on public.rips_pulls (game_id) where is_beta and undone_at is null;

-- a session stops working while its owner still has the first-login PIN, and for beta accounts once beta testing is off
create or replace function public.rips_cust(p_token text) returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v bigint; c public.rips_customers;
begin
  if coalesce(p_token,'') = '' then return null; end if;
  update public.rips_sessions set last_seen = now() where token_hash = public.rips_sha(p_token) returning customer_id into v;
  if v is null then return null; end if;
  select * into c from public.rips_customers where id = v;
  if c.must_reset then return null; end if;
  if c.is_beta and not (select beta_on from public.rips_settings where id = 1) then return null; end if;
  return v;
end $$;

create or replace function public.rips_me_json(p_customer bigint) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'name', name, 'phone', phone, 'email', email, 'credits_cents', credits_cents, 'is_test', is_test, 'created_at', created_at,
                            'ref_bank_cents', ref_bank_cents, 'ref_code', ref_code, 'is_beta', is_beta, 'is_staff', is_staff, 'demo', demo,
                            'locked_cents', least(locked_cents, credits_cents))
    from public.rips_customers where id = p_customer $$;

drop function if exists public.rips_signup(text, text, text, text, text);
create or replace function public.rips_signup(p_phone text, p_name text, p_pin text, p_ref text default null, p_email text default null, p_beta text default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); v_name text := trim(coalesce(p_name,'')); v_id bigint;
  v_code text := upper(regexp_replace(coalesce(p_ref,''), '[^A-Za-z0-9]', '', 'g')); v_by bigint; v_email text := nullif(lower(trim(coalesce(p_email,''))), '');
  v_beta text := upper(regexp_replace(coalesce(p_beta,''), '[^A-Za-z0-9]', '', 'g')); s public.rips_settings;
begin
  select * into s from public.rips_settings where id = 1;
  if v_beta <> '' then
    if not s.beta_on then return jsonb_build_object('ok', false, 'error', 'Beta testing is not open right now. Clear the beta code to sign up normally.'); end if;
    if v_beta <> coalesce(s.beta_code, '') then return jsonb_build_object('ok', false, 'error', 'That beta code is not valid. Check the invite link, or clear the code.'); end if;
  elsif not s.public_open then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
  if length(v_phone) = 11 and left(v_phone,1) = '1' then v_phone := substr(v_phone, 2); end if;
  if length(v_phone) <> 10 then return jsonb_build_object('ok', false, 'error', 'Enter a 10-digit phone number.'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter your name.'); end if;
  if v_email is not null and not public.rips_email_ok(v_email) then return jsonb_build_object('ok', false, 'error', 'Enter a valid email address.'); end if;
  if coalesce(p_pin,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  if exists (select 1 from public.rips_customers where phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'That phone number already has an account. Sign in instead.'); end if;
  if v_code <> '' and v_beta = '' then
    select id into v_by from public.rips_customers where ref_code = v_code and not is_test and not is_beta;
    if v_by is null then return jsonb_build_object('ok', false, 'error', 'That referral code was not found. Check it, or clear it to sign up without one.'); end if;
  end if;
  insert into public.rips_customers (phone, name, email, pin_hash, referred_by, is_beta) values (v_phone, v_name, v_email, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), v_by, v_beta <> '') returning id into v_id;
  if v_beta <> '' then perform public.rips_move(v_id, 10000, 'test', 'Beta test money', null, null);
  else perform public.rips_ref_code_for(v_id); end if;
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(v_id), 'me', public.rips_me_json(v_id), 'referred', v_by is not null);
end $$;

create or replace function public.rips_login(p_phone text, p_pin text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); c public.rips_customers; s public.rips_settings;
begin
  select * into s from public.rips_settings where id = 1;
  if length(v_phone) = 11 and left(v_phone,1) = '1' then v_phone := substr(v_phone, 2); end if;
  select * into c from public.rips_customers where phone = v_phone and not is_test for update;
  if not found then
    if not s.public_open then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
    return jsonb_build_object('ok', false, 'error', 'Wrong phone number or PIN.');
  end if;
  if not s.public_open and not c.is_staff and not c.is_beta then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
  if c.locked_until is not null and c.locked_until > now() then return jsonb_build_object('ok', false, 'error', 'Too many tries. Wait 15 minutes or ask staff to reset your PIN.'); end if;
  if c.pin_hash <> extensions.crypt(coalesce(p_pin,''), c.pin_hash) then
    update public.rips_customers set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
           locked_until = case when fails + 1 >= 5 then now() + interval '15 minutes' else locked_until end where id = c.id;
    return jsonb_build_object('ok', false, 'error', 'Wrong phone number or PIN.');
  end if;
  update public.rips_customers set fails = 0, locked_until = null where id = c.id;
  if c.is_beta and not s.beta_on then return jsonb_build_object('ok', false, 'error', 'Beta testing has ended. Thank you for helping us test!'); end if;
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(c.id), 'me', public.rips_me_json(c.id), 'must_reset', c.must_reset);
end $$;

-- first sign-in with the starter PIN: the account is unusable until a new PIN is chosen
create or replace function public.rips_first_pin(p_token text, p_pin text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint; c public.rips_customers;
begin
  select customer_id into v_id from public.rips_sessions where token_hash = public.rips_sha(coalesce(p_token,''));
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if not c.must_reset then return jsonb_build_object('ok', false, 'error', 'Your PIN is already set.'); end if;
  if coalesce(p_pin,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  if p_pin in ('123456', '1234', '0000', '1111', '12345', '12345678') then return jsonb_build_object('ok', false, 'error', 'Choose a PIN that is harder to guess.'); end if;
  update public.rips_customers set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), must_reset = false, fails = 0, locked_until = null where id = v_id;
  delete from public.rips_sessions where customer_id = v_id and token_hash <> public.rips_sha(p_token);
  return jsonb_build_object('ok', true, 'me', public.rips_me_json(v_id));
end $$;

CREATE OR REPLACE FUNCTION public.rips_move(p_customer bigint, p_delta bigint, p_kind text, p_ref text, p_staff text, p_method text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_bal bigint; v_test boolean;
begin
  update public.rips_customers set credits_cents = credits_cents + p_delta where id = p_customer returning credits_cents, (is_test or is_beta) into v_bal, v_test;
  insert into public.rips_ledger (customer_id, delta_cents, balance_after, kind, ref, staff, method, is_test)
    values (p_customer, p_delta, v_bal, p_kind, p_ref, p_staff, p_method, v_test);
  if not v_test and p_kind in ('load', 'buy') then
    perform public.rips_ref_eval(p_customer, case when p_kind = 'load' then p_delta else 0 end);
  end if;
  return v_bal;
end $function$;

CREATE OR REPLACE FUNCTION public.rips_buy(p_token text, p_game bigint, p_qty integer, p_client_seed text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; g public.rips_games; v_seed text;
  v_done int := 0; v_out jsonb := '[]'::jsonb; v_nonce bigint; v_hex text; v_r1 numeric; v_r2 numeric; v_r3 numeric; v_ppb int;
  wf numeric; wm numeric; wl numeric; wg numeric; sf numeric; sm numeric; sl numeric; sact numeric;
  v_tier text; v_tw numeric; v_idx numeric; v_acc numeric; k public.rips_cards; v_pick public.rips_cards; p public.rips_pulls;
  v_two52 numeric := 4503599627370496; v_bal bigint; v_left int; v_reprice boolean := false; v_d numeric;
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
    if c.is_test and c.demo then v_d := least(sl * 9, sf); sl := sl + v_d; sf := sf - v_d; end if;   -- demo: legendary 10x, taken from the floor share
    exit when sact <= 0;                                  -- sold out: never a jackpot-only pool
    if c.is_test then g.test_nonce := g.test_nonce + 1; v_nonce := g.test_nonce;
    else g.nonce := g.nonce + 1; v_nonce := g.nonce; end if;
    v_hex := encode(extensions.hmac((case when c.is_test then 'test:' else '' end) || v_seed || ':' || v_nonce, g.server_seed, 'sha256'), 'hex');
    v_r1 := public.rips_hex52(substr(v_hex, 1, 13)); v_r2 := public.rips_hex52(substr(v_hex, 14, 13)); v_r3 := public.rips_hex52(substr(v_hex, 27, 13));
    v_ppb := public.rips_grail_ppb(g);
    if c.is_test and c.demo then v_ppb := least(500000000, v_ppb * 10); end if;                       -- demo: jackpot 10x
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
    insert into public.rips_pulls (game_id, customer_id, card_id, card_name, photo_url, tier, price_cents, value_cents, buyback_cents, is_test, is_beta,
                                   nonce, client_seed, roll_hex, grail_ppb, seed_hash)
      values (g.id, v_id, v_pick.id, v_pick.name, v_pick.photo_url, v_pick.tier, g.price_cents, v_pick.value_cents,
              floor(v_pick.value_cents * v_pick.buyback_pct / 100.0)::int, c.is_test, c.is_beta, v_nonce, v_seed, v_hex, v_ppb, g.seed_hash)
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
  if not c.is_test then update public.rips_customers set locked_cents = greatest(0, locked_cents - g.price_cents::bigint * v_done) where id = v_id; end if;   -- gift credits are spent first
  if v_reprice then perform public.rips_reprice_stock(g.id); end if;
  select * into g from public.rips_games where id = g.id;
  return jsonb_build_object('ok', true, 'pulls', v_out, 'credits_cents', v_bal, 'bought', v_done, 'game', public.rips_game_json(g, false));
end $function$;

CREATE OR REPLACE FUNCTION public.rips_test_add(p_token text, p_amount bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if not c.is_test and not c.is_beta then return jsonb_build_object('ok', false, 'error', 'Test accounts only.'); end if;
  if p_amount is null or p_amount < 1 or p_amount > 10000000 then return jsonb_build_object('ok', false, 'error', 'Bad amount.'); end if;
  return jsonb_build_object('ok', true, 'credits_cents', public.rips_move(v_id, p_amount, 'test', case when c.is_beta then 'Beta test money' else 'Test money' end, c.staff_user, null));
end $function$;

CREATE OR REPLACE FUNCTION public.rips_request(p_token text, p_kind text, p_amount bigint, p_via text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_req bigint; v_fee bigint := 0; v_via text := case when p_via in ('cashapp','show') then p_via else null end;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_kind not in ('add','cashout') then return jsonb_build_object('ok', false, 'error', 'Bad request.'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if c.is_beta then return jsonb_build_object('ok', false, 'error', 'Beta accounts use test money only.'); end if;
  if exists (select 1 from public.rips_requests where customer_id = v_id and status = 'pending') then
    return jsonb_build_object('ok', false, 'error', 'You already have a request waiting for staff.'); end if;
  if p_kind = 'add' then
    if p_amount is null or p_amount < 100 or p_amount > 500000 then return jsonb_build_object('ok', false, 'error', 'Enter an amount from $1 to $5,000.'); end if;
  else
    v_via := 'show';
    if p_amount is null or p_amount < 200 then return jsonb_build_object('ok', false, 'error', 'The smallest cash out is $2.00.'); end if;
    if p_amount > c.credits_cents then return jsonb_build_object('ok', false, 'error', 'You do not have that many credits.'); end if;
    if p_amount > c.credits_cents - least(c.locked_cents, c.credits_cents) then return jsonb_build_object('ok', false, 'error', 'Gift credits can be spent on packs but not cashed out. You can cash out up to $' || to_char((c.credits_cents - least(c.locked_cents, c.credits_cents)) / 100.0, 'FM999999990.00') || '.'); end if;
    if exists (select 1 from public.rips_pulls where customer_id = v_id and decision = 'pending') then
      return jsonb_build_object('ok', false, 'error', 'Choose keep or sell on your open pulls first.'); end if;
    v_fee := public.rips_fee(p_amount);
  end if;
  insert into public.rips_requests (customer_id, kind, amount_cents, fee_cents, is_test, via) values (v_id, p_kind, p_amount, v_fee, c.is_test, v_via) returning id into v_req;
  return jsonb_build_object('ok', true, 'id', v_req, 'fee_cents', v_fee, 'via', v_via);
end $function$;

CREATE OR REPLACE FUNCTION public.rips_redeem(p_token text, p_pull bigint, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id bigint := public.rips_cust(p_token);
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if (select is_beta from public.rips_customers where id = v_id) then return jsonb_build_object('ok', false, 'error', 'Beta accounts cannot redeem cards. Sell it back for test credits instead.'); end if;
  update public.rips_pulls set redeem_at = case when coalesce(p_on, true) then coalesce(redeem_at, now()) else null end
    where id = p_pull and customer_id = v_id and decision = 'kept' and delivered_at is null;
  if not found then return jsonb_build_object('ok', false, 'error', 'That card is not in your cards.'); end if;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.rips_decide(p_token text, p_pull bigint, p_choice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id bigint := public.rips_cust(p_token); p public.rips_pulls; v_bal bigint; v_q int;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_choice not in ('sell','keep') then return jsonb_build_object('ok', false, 'error', 'Bad choice.'); end if;
  perform 1 from public.rips_customers where id = v_id for update;
  select * into p from public.rips_pulls where id = p_pull and customer_id = v_id for update;
  if not found or p.decision = 'reset' then return jsonb_build_object('ok', false, 'error', 'Pull not found.'); end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.rips_staff_load(p_user text, p_pass text, p_customer bigint, p_amount bigint, p_method text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare c public.rips_customers; v_u text := lower(trim(p_user)); v_bal bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_amount is null or p_amount < 100 or p_amount > 500000 then return jsonb_build_object('ok', false, 'error', 'Enter an amount from $1 to $5,000.'); end if;
  if p_method not in ('cash','cashapp','venmo','paypal','zelle','square') then return jsonb_build_object('ok', false, 'error', 'Choose how it was paid.'); end if;
  select * into c from public.rips_customers where id = p_customer for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Customer not found.'); end if;
  if c.is_beta then return jsonb_build_object('ok', false, 'error', 'Beta accounts use test money only.'); end if;
  v_bal := public.rips_move(c.id, p_amount, 'load', 'Added funds', v_u, p_method);
  if not c.is_test then perform public.rips_show_post(1, p_amount, p_method, v_u); end if;
  return jsonb_build_object('ok', true, 'credits_cents', v_bal);
end $function$;

CREATE OR REPLACE FUNCTION public.rips_reminders_due()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object('customer_id', c.id, 'name', c.name, 'email', c.email,
             'cards', jsonb_agg(jsonb_build_object('id', p.id, 'name', p.card_name, 'value_cents', p.value_cents, 'buyback_cents', p.buyback_cents,
                                                   'sell_on', p.decided_at + interval '37 days') order by p.decided_at, p.id)) as x
      from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id
     where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is null and p.reminded_at is null and not p.is_test and not p.is_beta
       and p.decided_at < now() - interval '30 days' and p.decided_at > now() - interval '37 days'
       and c.email is not null and not c.is_test
     group by c.id, c.name, c.email
     limit 200) q
$function$;

CREATE OR REPLACE FUNCTION public.rips_staff_state(p_user text, p_pass text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_games jsonb; v_cats jsonb; v_reqs jsonb; v_hand jsonb; v_set jsonb; v_tot jsonb; v_feat jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(public.rips_game_json(g, true) order by g.id desc), '[]'::jsonb) into v_games from public.rips_games g where not g.deleted;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'sort', sort) order by sort, id), '[]'::jsonb) into v_cats from public.rips_categories;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'amount_cents', r.amount_cents, 'fee_cents', r.fee_cents, 'is_test', r.is_test, 'via', r.via,
           'created_at', r.created_at, 'customer', c.name, 'phone', c.phone, 'email', c.email, 'credits_cents', c.credits_cents) order by r.id), '[]'::jsonb) into v_reqs
    from public.rips_requests r join public.rips_customers c on c.id = r.customer_id where r.status = 'pending';
  select coalesce(jsonb_agg(public.rips_pull_json(p) || jsonb_build_object('customer', c.name, 'phone', c.phone, 'game', g.name) order by p.redeem_at, p.id), '[]'::jsonb) into v_hand
    from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id join public.rips_games g on g.id = p.game_id
    where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is not null;
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'is_test', f.is_test, 'created_at', f.created_at, 'customer', c.name, 'phone', c.phone) order by f.id), '[]'::jsonb) into v_feat
    from public.rips_feedback f join public.rips_customers c on c.id = f.customer_id where f.status = 'new';
  select jsonb_build_object('public_open', public_open, 'split', split, 'cashtag', cashtag, 'beta_on', beta_on, 'beta_code', beta_code,
           'beta_testers', (select count(*) from public.rips_customers where is_beta),
           'beta_pulls', (select coalesce(jsonb_object_agg(game_id, n), '{}'::jsonb) from (select game_id, count(*) n from public.rips_pulls where is_beta and undone_at is null group by game_id) q)) into v_set from public.rips_settings where id = 1;
  select jsonb_build_object(
      'credits_owed_cents', (select coalesce(sum(credits_cents),0) from public.rips_customers where not is_test and not is_beta),
      'customers', (select count(*) from public.rips_customers where not is_test and not is_beta),
      'loaded_cents', (select coalesce(sum(delta_cents),0) from public.rips_ledger where kind = 'load' and not is_test),
      'cashed_out_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'cashout' and not is_test),
      'fees_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'fee' and not is_test),
      'stored_cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and redeem_at is null and not is_test and not is_beta),
      'stored_value_cents', (select coalesce(sum(value_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test and not is_beta),
      'overdue_cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and redeem_at is null and not is_test and not is_beta and decided_at < now() - interval '37 days')
    ) into v_tot;
  return jsonb_build_object('ok', true, 'games', v_games, 'categories', v_cats, 'requests', v_reqs, 'handover', v_hand, 'features', v_feat, 'settings', v_set, 'totals', v_tot);
end $function$;

-- staff on the customer side: start a demo session (pretend money, nothing counts, big hits 10x easier)
create or replace function public.rips_demo_start(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_demo bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id;
  if not c.is_staff then return jsonb_build_object('ok', false, 'error', 'Staff only.'); end if;
  select id into v_demo from public.rips_customers where phone = 'demo:' || c.phone;
  if v_demo is null then
    insert into public.rips_customers (phone, name, pin_hash, is_test, demo, staff_user) values ('demo:' || c.phone, c.name || ' (demo)', '-', true, true, lower(c.name)) returning id into v_demo;
  end if;
  if (select credits_cents from public.rips_customers where id = v_demo) < 5000 then perform public.rips_move(v_demo, 50000, 'test', 'Demo money', lower(c.name), null); end if;
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(v_demo));
end $$;

-- gift credits: spendable on packs, not cashable until spent (sell-backs of what they pull are theirs to cash out)
create or replace function public.rips_staff_gift(p_user text, p_pass text, p_customer bigint, p_amount bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare c public.rips_customers; v_bal bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_amount is null or p_amount < 100 or p_amount > 100000 then return jsonb_build_object('ok', false, 'error', 'Enter a gift from $1 to $1,000.'); end if;
  select * into c from public.rips_customers where id = p_customer and not is_test for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Customer not found.'); end if;
  update public.rips_customers set locked_cents = least(locked_cents, credits_cents) + p_amount where id = c.id;
  v_bal := public.rips_move(c.id, p_amount, 'gift', 'Gift from House of Cards', lower(trim(p_user)), null);
  return jsonb_build_object('ok', true, 'credits_cents', v_bal);
end $$;

-- put a pack back the way it was before beta testers played it
create or replace function public.rips_beta_undo(p_game bigint) returns int language plpgsql security definer set search_path = public, extensions as $$
declare p public.rips_pulls; v_n int := 0; v_sales bigint := 0; v_pay bigint := 0;
begin
  perform 1 from public.rips_games where id = p_game for update;
  for p in select * from public.rips_pulls where game_id = p_game and is_beta and undone_at is null order by id for update loop
    v_n := v_n + 1; v_sales := v_sales + p.price_cents;
    if p.decision = 'sold' then v_pay := v_pay + p.buyback_cents;          -- already back in stock
    else
      v_pay := v_pay + p.value_cents;
      update public.rips_cards set qty = qty + 1 where id = p.card_id;
      update public.rips_pulls set decision = 'reset', redeem_at = null where id = p.id;
    end if;
    update public.rips_pulls set undone_at = now() where id = p.id;
  end loop;
  if v_n > 0 then
    update public.rips_games set sales_cents = greatest(0, sales_cents - v_sales), payout_cents = payout_cents - v_pay where id = p_game;
    perform public.rips_reprice_stock(p_game);
  end if;
  return v_n;
end $$;

create or replace function public.rips_staff_beta_reset(p_user text, p_pass text, p_game bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if not (select beta_on from public.rips_settings where id = 1) then return jsonb_build_object('ok', false, 'error', 'Beta testing is off.'); end if;
  return jsonb_build_object('ok', true, 'undone', public.rips_beta_undo(p_game));
end $$;

-- turn beta testing on/off, or make a new invite code. Turning it off resets every pack and locks the beta accounts.
create or replace function public.rips_staff_beta(p_user text, p_pass text, p_on boolean default null, p_new_code boolean default false) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.rips_settings; v_g bigint; v_undone int := 0;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if coalesce(p_new_code, false) then update public.rips_settings set beta_code = upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8)) where id = 1; end if;
  if p_on is not null then
    if not p_on then
      for v_g in select distinct game_id from public.rips_pulls where is_beta and undone_at is null loop v_undone := v_undone + public.rips_beta_undo(v_g); end loop;
    end if;
    update public.rips_settings set beta_on = p_on where id = 1;
  end if;
  select * into s from public.rips_settings where id = 1;
  return jsonb_build_object('ok', true, 'beta_on', s.beta_on, 'beta_code', s.beta_code, 'undone', v_undone);
end $$;

-- customers with their results: packs opened, spent, what they got back, and whether they are up or down
create or replace function public.rips_staff_customers(p_user text, p_pass text, p_q text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_q text := lower(trim(coalesce(p_q,''))); v_d text := regexp_replace(lower(trim(coalesce(p_q,''))), '\D', '', 'g'); v jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'email', c.email, 'credits_cents', c.credits_cents, 'is_test', c.is_test,
           'is_beta', c.is_beta, 'is_staff', c.is_staff, 'locked_cents', least(c.locked_cents, c.credits_cents),
           'locked', c.locked_until is not null and c.locked_until > now(), 'created_at', c.created_at,
           'cards', k.n, 'cards_value_cents', k.v, 'overdue', k.o,
           'packs', t.packs, 'spent_cents', t.spent, 'won_cents', t.won, 'net_cents', t.won - t.spent, 'best_cents', t.best,
           'loaded_cents', l.loaded, 'gifted_cents', l.gifted, 'cashed_cents', l.cashed) order by c.name), '[]'::jsonb) into v
    from (select * from public.rips_customers where not is_test and (v_q = '' or lower(name) like '%' || v_q || '%' or lower(coalesce(email,'')) like '%' || v_q || '%' or (v_d <> '' and phone like '%' || v_d || '%'))
          order by name limit 500) c
    left join lateral (select count(*) as n, coalesce(sum(value_cents),0) as v, count(*) filter (where redeem_at is null and decided_at < now() - interval '37 days') as o
                         from public.rips_pulls p where p.customer_id = c.id and p.decision = 'kept' and p.delivered_at is null) k on true
    left join lateral (select count(*) as packs, coalesce(sum(price_cents),0) as spent, coalesce(max(value_cents),0) as best,
                              coalesce(sum(case when decision = 'sold' then buyback_cents else value_cents end),0) as won
                         from public.rips_pulls p where p.customer_id = c.id) t on true
    left join lateral (select coalesce(sum(delta_cents) filter (where kind = 'load'),0) as loaded, coalesce(sum(delta_cents) filter (where kind = 'gift'),0) as gifted,
                              coalesce(-sum(delta_cents) filter (where kind in ('cashout','fee')),0) as cashed
                         from public.rips_ledger g where g.customer_id = c.id) l on true;
  return jsonb_build_object('ok', true, 'customers', v, 'totals', jsonb_build_object(
    'customers', (select count(*) from public.rips_customers where not is_test and not is_beta),
    'credits_cents', (select coalesce(sum(credits_cents),0) from public.rips_customers where not is_test and not is_beta),
    'cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test and not is_beta),
    'cards_value_cents', (select coalesce(sum(value_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test and not is_beta),
    'cards_buyback_cents', (select coalesce(sum(buyback_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test and not is_beta)));
end $$;

-- staff accounts on the customer side. Starter PIN 123456; the first sign-in forces a new PIN.
do $$ declare r record; begin
  for r in select * from (values ('7313639478','Reggie'), ('2567633389','Manny'), ('3213059361','Hailey')) as t(phone, name) loop
    if exists (select 1 from public.rips_customers where phone = r.phone) then
      update public.rips_customers set is_staff = true, must_reset = true, pin_hash = extensions.crypt('123456', extensions.gen_salt('bf', 8)), fails = 0, locked_until = null
        where phone = r.phone and not is_staff;
    else
      insert into public.rips_customers (phone, name, pin_hash, is_staff, must_reset) values (r.phone, r.name, extensions.crypt('123456', extensions.gen_salt('bf', 8)), true, true);
    end if;
  end loop;
end $$;
select public.rips_ref_code_for(id) from public.rips_customers where is_staff and ref_code is null;

do $$ declare f text; begin
  foreach f in array array['rips_cust(text)','rips_me_json(bigint)','rips_beta_undo(bigint)','rips_signup(text,text,text,text,text,text)','rips_first_pin(text,text)','rips_demo_start(text)',
    'rips_staff_gift(text,text,bigint,bigint)','rips_staff_beta_reset(text,text,bigint)','rips_staff_beta(text,text,boolean,boolean)','rips_staff_customers(text,text,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['rips_signup(text,text,text,text,text,text)','rips_first_pin(text,text)','rips_demo_start(text)',
    'rips_staff_gift(text,text,bigint,bigint)','rips_staff_beta_reset(text,text,bigint)','rips_staff_beta(text,text,boolean,boolean)','rips_staff_customers(text,text,text)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
