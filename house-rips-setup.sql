-- House Rips — accounts, credits, games, pulls, staff queues.
-- All access is through SECURITY DEFINER functions; tables are closed to anon.
-- Pricing / odds mirror house-of-cards/rips-math.js exactly (integer math).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.rips_settings (
  id int primary key default 1 check (id = 1),
  public_open boolean not null default false,
  split jsonb not null default '{"reggie":100,"manny":0,"hailey":0}'::jsonb
);
insert into public.rips_settings (id) values (1) on conflict do nothing;

create table if not exists public.rips_categories (
  id bigserial primary key, name text not null unique, sort int not null default 0, active boolean not null default true
);
insert into public.rips_categories (name, sort) values ('Pokemon', 1) on conflict do nothing;

create table if not exists public.rips_games (
  id bigserial primary key,
  category_id bigint references public.rips_categories(id),
  name text not null,
  art_url text not null default '',
  house_pct int not null default 50,
  rate_pcm int not null default 200,
  price_cents int not null default 0,
  status text not null default 'draft',          -- draft | live | paused
  reveals text[] not null default array['reel','wheel','pick','vault'],
  server_seed text not null,
  seed_hash text not null,
  nonce bigint not null default 0,
  test_nonce bigint not null default 0,
  seed_first_nonce bigint not null default 1,
  sales_cents bigint not null default 0,
  payout_cents bigint not null default 0,
  deleted boolean not null default false,
  created_by text, created_at timestamptz not null default now()
);

create table if not exists public.rips_cards (
  id bigserial primary key,
  game_id bigint not null references public.rips_games(id),
  name text not null default '',
  photo_url text not null default '',
  value_cents int not null check (value_cents >= 0),
  tier text not null check (tier in ('floor','mid','legendary','grand')),
  buyback_pct int not null default 80 check (buyback_pct between 0 and 100),
  qty int not null default 1 check (qty >= 0),
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists rips_cards_game on public.rips_cards(game_id);

create table if not exists public.rips_customers (
  id bigserial primary key,
  phone text not null unique,
  name text not null,
  pin_hash text not null,
  credits_cents bigint not null default 0 check (credits_cents >= 0),
  is_test boolean not null default false,
  staff_user text,
  fails int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.rips_sessions (
  token_hash text primary key,
  customer_id bigint not null references public.rips_customers(id),
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table if not exists public.rips_pulls (
  id bigserial primary key,
  game_id bigint not null references public.rips_games(id),
  customer_id bigint not null references public.rips_customers(id),
  card_id bigint not null references public.rips_cards(id),
  card_name text not null default '', photo_url text not null default '', tier text not null,
  price_cents int not null, value_cents int not null, buyback_cents int not null,
  decision text not null default 'pending',     -- pending | sold | kept
  decided_at timestamptz, delivered_at timestamptz, delivered_by text,
  is_test boolean not null default false,
  nonce bigint not null, client_seed text not null, roll_hex text not null, grail_ppb int not null, seed_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists rips_pulls_cust on public.rips_pulls(customer_id, id desc);
create index if not exists rips_pulls_game on public.rips_pulls(game_id, id desc);

create table if not exists public.rips_ledger (
  id bigserial primary key,
  customer_id bigint not null references public.rips_customers(id),
  delta_cents bigint not null, balance_after bigint not null,
  kind text not null,                            -- load | buy | buyback | cashout | fee | test
  ref text, staff text, method text, is_test boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists rips_ledger_cust on public.rips_ledger(customer_id, id desc);

create table if not exists public.rips_requests (
  id bigserial primary key,
  customer_id bigint not null references public.rips_customers(id),
  kind text not null check (kind in ('add','cashout')),
  amount_cents bigint not null check (amount_cents > 0),
  fee_cents bigint not null default 0,
  status text not null default 'pending',        -- pending | accepted | denied | cancelled
  method text, staff text, is_test boolean not null default false,
  created_at timestamptz not null default now(), resolved_at timestamptz
);
create index if not exists rips_requests_status on public.rips_requests(status, id);

create table if not exists public.rips_seed_log (
  id bigserial primary key, game_id bigint not null, server_seed text not null, seed_hash text not null,
  first_nonce bigint not null, last_nonce bigint not null, revealed_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['rips_settings','rips_categories','rips_games','rips_cards','rips_customers','rips_sessions','rips_pulls','rips_ledger','rips_requests','rips_seed_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function public.rips_sha(p text) returns text language sql immutable set search_path = public, extensions as
$$ select encode(extensions.digest(p, 'sha256'), 'hex') $$;

create or replace function public.rips_hex52(p text) returns numeric language sql immutable as
$$ select (('x' || lpad(p, 16, '0'))::bit(64)::bigint)::numeric $$;

create or replace function public.rips_cust(p_token text) returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v bigint;
begin
  if coalesce(p_token,'') = '' then return null; end if;
  update public.rips_sessions set last_seen = now() where token_hash = public.rips_sha(p_token) returning customer_id into v;
  return v;
end $$;

create or replace function public.rips_new_session(p_customer bigint) returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_tok text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  delete from public.rips_sessions where customer_id = p_customer and last_seen < now() - interval '180 days';
  insert into public.rips_sessions (token_hash, customer_id) values (public.rips_sha(v_tok), p_customer);
  return v_tok;
end $$;

create or replace function public.rips_fee(p_amount bigint) returns bigint language sql immutable as
$$ select least(5000, greatest(100, round(p_amount * 5 / 100.0)))::bigint $$;

create or replace function public.rips_surplus(g public.rips_games) returns bigint language sql immutable as
$$ select floor(g.sales_cents * (100 - least(95, greatest(0, g.house_pct))) / 100.0)::bigint - g.payout_cents $$;

-- live grail chance in parts per billion
create or replace function public.rips_grail_ppb(g public.rips_games) returns int language plpgsql stable security definer set search_path = public as $$
declare v_gq bigint; v_gmax bigint; v_s bigint;
begin
  select coalesce(sum(qty),0), coalesce(max(value_cents),0) into v_gq, v_gmax
    from public.rips_cards where game_id = g.id and not deleted and qty > 0 and tier = 'grand';
  if v_gq <= 0 then return 0; end if;
  if v_gmax <= 0 then return 10000; end if;
  v_s := least(v_gmax, greatest(0, public.rips_surplus(g)));
  return 10000 + floor(4990000::numeric * v_s / v_gmax)::int;
end $$;

create or replace function public.rips_reprice(p_game bigint) returns int language plpgsql security definer set search_path = public as $$
declare g public.rips_games; v_n numeric; v_vsum numeric; v_gq numeric; v_gsum numeric; v_r numeric; v_h numeric; v_price numeric;
begin
  select * into g from public.rips_games where id = p_game;
  if not found then return 0; end if;
  select coalesce(sum(qty) filter (where tier <> 'grand'),0), coalesce(sum(qty::numeric * value_cents) filter (where tier <> 'grand'),0),
         coalesce(sum(qty) filter (where tier = 'grand'),0), coalesce(sum(qty::numeric * value_cents) filter (where tier = 'grand'),0)
    into v_n, v_vsum, v_gq, v_gsum
    from public.rips_cards where game_id = p_game and not deleted and qty > 0;
  v_h := least(95, greatest(0, g.house_pct));
  if v_n <= 0 then v_price := 0;
  else
    v_r := case when v_gq > 0 then least(500, greatest(1, g.rate_pcm)) else 0 end;
    if v_gq <= 0 then v_gq := 1; end if;
    v_price := greatest(1, ceil(((100000 - v_r) * v_vsum * v_gq + v_r * v_gsum * v_n) * 100 / (100000 * v_n * v_gq * (100 - v_h))));
  end if;
  update public.rips_games set price_cents = v_price::int where id = p_game;
  return v_price::int;
end $$;

create or replace function public.rips_game_json(g public.rips_games, p_staff boolean) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_cards jsonb; v_since jsonb; v_opened bigint; v jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'photo_url', c.photo_url, 'value_cents', c.value_cents,
           'tier', c.tier, 'buyback_pct', c.buyback_pct, 'buyback_cents', floor(c.value_cents * c.buyback_pct / 100.0)::int, 'qty', c.qty)
           order by c.value_cents desc, c.id), '[]'::jsonb)
    into v_cards from public.rips_cards c where c.game_id = g.id and not c.deleted;
  select count(*) into v_opened from public.rips_pulls where game_id = g.id and not is_test;
  select jsonb_object_agg(t.tier, (select count(*) from public.rips_pulls p where p.game_id = g.id and not p.is_test
           and p.id > coalesce((select max(id) from public.rips_pulls q where q.game_id = g.id and not q.is_test and q.tier = t.tier), 0)))
    into v_since from (values ('floor'),('mid'),('legendary'),('grand')) as t(tier);
  v := jsonb_build_object('id', g.id, 'name', g.name, 'art_url', g.art_url, 'category_id', g.category_id, 'price_cents', g.price_cents,
         'status', g.status, 'reveals', to_jsonb(g.reveals), 'cards', v_cards, 'grail_ppb', public.rips_grail_ppb(g),
         'since', v_since, 'opened', v_opened, 'seed_hash', g.seed_hash);
  if p_staff then
    v := v || jsonb_build_object('house_pct', g.house_pct, 'rate_pcm', g.rate_pcm, 'sales_cents', g.sales_cents, 'payout_cents', g.payout_cents,
           'surplus_cents', public.rips_surplus(g), 'nonce', g.nonce);
  end if;
  return v;
end $$;

create or replace function public.rips_me_json(p_customer bigint) returns jsonb language sql stable security definer set search_path = public as
$$ select jsonb_build_object('id', id, 'name', name, 'phone', phone, 'credits_cents', credits_cents, 'is_test', is_test, 'created_at', created_at)
     from public.rips_customers where id = p_customer $$;

create or replace function public.rips_pull_json(p public.rips_pulls) returns jsonb language sql immutable as
$$ select jsonb_build_object('id', p.id, 'game_id', p.game_id, 'card_id', p.card_id, 'name', p.card_name, 'photo_url', p.photo_url, 'tier', p.tier,
     'price_cents', p.price_cents, 'value_cents', p.value_cents, 'buyback_cents', p.buyback_cents, 'decision', p.decision,
     'delivered', p.delivered_at is not null, 'is_test', p.is_test, 'nonce', p.nonce, 'client_seed', p.client_seed, 'roll_hex', p.roll_hex,
     'grail_ppb', p.grail_ppb, 'seed_hash', p.seed_hash, 'created_at', p.created_at) $$;

-- credit movement: the ONLY place a balance changes
create or replace function public.rips_move(p_customer bigint, p_delta bigint, p_kind text, p_ref text, p_staff text, p_method text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_bal bigint; v_test boolean;
begin
  update public.rips_customers set credits_cents = credits_cents + p_delta where id = p_customer returning credits_cents, is_test into v_bal, v_test;
  insert into public.rips_ledger (customer_id, delta_cents, balance_after, kind, ref, staff, method, is_test)
    values (p_customer, p_delta, v_bal, p_kind, p_ref, p_staff, p_method, v_test);
  return v_bal;
end $$;

-- ---------------------------------------------------------------- customer: accounts
create or replace function public.rips_signup(p_phone text, p_name text, p_pin text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); v_name text := trim(coalesce(p_name,'')); v_id bigint;
begin
  if not (select public_open from public.rips_settings where id = 1) then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
  if length(v_phone) = 11 and left(v_phone,1) = '1' then v_phone := substr(v_phone, 2); end if;
  if length(v_phone) <> 10 then return jsonb_build_object('ok', false, 'error', 'Enter a 10-digit phone number.'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter your name.'); end if;
  if coalesce(p_pin,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  if exists (select 1 from public.rips_customers where phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'That phone number already has an account. Sign in instead.'); end if;
  insert into public.rips_customers (phone, name, pin_hash) values (v_phone, v_name, extensions.crypt(p_pin, extensions.gen_salt('bf', 8))) returning id into v_id;
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(v_id), 'me', public.rips_me_json(v_id));
end $$;

create or replace function public.rips_login(p_phone text, p_pin text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); c public.rips_customers;
begin
  if not (select public_open from public.rips_settings where id = 1) then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
  if length(v_phone) = 11 and left(v_phone,1) = '1' then v_phone := substr(v_phone, 2); end if;
  select * into c from public.rips_customers where phone = v_phone and not is_test for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Wrong phone number or PIN.'); end if;
  if c.locked_until is not null and c.locked_until > now() then return jsonb_build_object('ok', false, 'error', 'Too many tries. Wait 15 minutes or ask staff to reset your PIN.'); end if;
  if c.pin_hash <> extensions.crypt(coalesce(p_pin,''), c.pin_hash) then
    update public.rips_customers set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
           locked_until = case when fails + 1 >= 5 then now() + interval '15 minutes' else locked_until end where id = c.id;
    return jsonb_build_object('ok', false, 'error', 'Wrong phone number or PIN.');
  end if;
  update public.rips_customers set fails = 0, locked_until = null where id = c.id;
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(c.id), 'me', public.rips_me_json(c.id));
end $$;

create or replace function public.rips_logout(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin delete from public.rips_sessions where token_hash = public.rips_sha(coalesce(p_token,'')); return jsonb_build_object('ok', true); end $$;

create or replace function public.rips_change_pin(p_token text, p_old text, p_new text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if c.is_test then return jsonb_build_object('ok', false, 'error', 'Test accounts have no PIN.'); end if;
  if c.pin_hash <> extensions.crypt(coalesce(p_old,''), c.pin_hash) then return jsonb_build_object('ok', false, 'error', 'Current PIN is wrong.'); end if;
  if coalesce(p_new,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  update public.rips_customers set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 8)) where id = v_id;
  delete from public.rips_sessions where customer_id = v_id and token_hash <> public.rips_sha(p_token);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- customer: portal state
create or replace function public.rips_state(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v_test boolean; v_games jsonb; v_cats jsonb; v_pulls jsonb; v_reqs jsonb;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select is_test into v_test from public.rips_customers where id = v_id;
  select coalesce(jsonb_agg(public.rips_game_json(g, false) order by g.price_cents, g.id), '[]'::jsonb) into v_games
    from public.rips_games g where not g.deleted and g.price_cents > 0 and (g.status = 'live' or (v_test and g.status in ('draft','paused')));
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort, id), '[]'::jsonb) into v_cats from public.rips_categories where active;
  select coalesce(jsonb_agg(public.rips_pull_json(p) order by p.id desc), '[]'::jsonb) into v_pulls
    from public.rips_pulls p where p.customer_id = v_id and (p.decision = 'pending' or (p.decision = 'kept' and p.delivered_at is null));
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'amount_cents', amount_cents, 'fee_cents', fee_cents, 'status', status,
           'method', method, 'created_at', created_at) order by id desc), '[]'::jsonb) into v_reqs
    from (select * from public.rips_requests where customer_id = v_id order by id desc limit 10) r;
  return jsonb_build_object('ok', true, 'me', public.rips_me_json(v_id), 'categories', v_cats, 'games', v_games, 'pulls', v_pulls, 'requests', v_reqs, 'now', now());
end $$;

create or replace function public.rips_history(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v_led jsonb; v_pulls jsonb;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'delta_cents', delta_cents, 'balance_after', balance_after, 'kind', kind, 'ref', ref,
           'method', method, 'created_at', created_at) order by id desc), '[]'::jsonb) into v_led
    from (select * from public.rips_ledger where customer_id = v_id order by id desc limit 100) l;
  select coalesce(jsonb_agg(public.rips_pull_json(p) order by p.id desc), '[]'::jsonb) into v_pulls
    from (select * from public.rips_pulls where customer_id = v_id order by id desc limit 100) p;
  return jsonb_build_object('ok', true, 'ledger', v_led, 'pulls', v_pulls);
end $$;

-- ---------------------------------------------------------------- customer: buy + decide
create or replace function public.rips_buy(p_token text, p_game bigint, p_qty int, p_client_seed text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; g public.rips_games; v_seed text;
  v_done int := 0; v_out jsonb := '[]'::jsonb; v_n bigint; v_gq bigint; v_nonce bigint; v_hex text; v_r1 numeric; v_r2 numeric; v_ppb int;
  v_grail boolean; v_idx bigint; v_acc bigint; k public.rips_cards; v_pick public.rips_cards; p public.rips_pulls; v_two52 numeric := 4503599627370496; v_bal bigint;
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
    select coalesce(sum(qty) filter (where tier <> 'grand'),0), coalesce(sum(qty) filter (where tier = 'grand'),0) into v_n, v_gq
      from public.rips_cards where game_id = g.id and not deleted and qty > 0;
    exit when v_n <= 0;                                   -- sold out: never a grail-only pool
    if c.is_test then g.test_nonce := g.test_nonce + 1; v_nonce := g.test_nonce;
    else g.nonce := g.nonce + 1; v_nonce := g.nonce; end if;
    v_hex := encode(extensions.hmac((case when c.is_test then 'test:' else '' end) || v_seed || ':' || v_nonce, g.server_seed, 'sha256'), 'hex');
    v_r1 := public.rips_hex52(substr(v_hex, 1, 13)); v_r2 := public.rips_hex52(substr(v_hex, 14, 13));
    v_ppb := public.rips_grail_ppb(g);
    v_grail := v_gq > 0 and (v_r1 * 1000000000 < v_ppb::numeric * v_two52);
    v_idx := floor(v_r2 * (case when v_grail then v_gq else v_n end) / v_two52)::bigint;
    v_acc := 0; v_pick := null;
    for k in select * from public.rips_cards where game_id = g.id and not deleted and qty > 0 and ((tier = 'grand') = v_grail) order by id loop
      v_acc := v_acc + k.qty; v_pick := k; exit when v_idx < v_acc;
    end loop;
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

create or replace function public.rips_decide(p_token text, p_pull bigint, p_choice text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); p public.rips_pulls; v_bal bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_choice not in ('sell','keep') then return jsonb_build_object('ok', false, 'error', 'Bad choice.'); end if;
  perform 1 from public.rips_customers where id = v_id for update;
  select * into p from public.rips_pulls where id = p_pull and customer_id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pull not found.'); end if;
  select credits_cents into v_bal from public.rips_customers where id = v_id;
  if p.decision <> 'pending' then return jsonb_build_object('ok', true, 'already', true, 'decision', p.decision, 'credits_cents', v_bal); end if;
  if p_choice = 'sell' then
    update public.rips_pulls set decision = 'sold', decided_at = now() where id = p.id;
    if not p.is_test then
      perform 1 from public.rips_games where id = p.game_id for update;
      update public.rips_games set payout_cents = payout_cents - (p.value_cents - p.buyback_cents) where id = p.game_id;
      update public.rips_cards set qty = qty + 1 where id = p.card_id;      -- back into this pack's inventory
    end if;
    if p.buyback_cents > 0 then v_bal := public.rips_move(v_id, p.buyback_cents, 'buyback', p.card_name, null, null); end if;
    return jsonb_build_object('ok', true, 'decision', 'sold', 'credits_cents', v_bal);
  end if;
  update public.rips_pulls set decision = 'kept', decided_at = now() where id = p.id;
  return jsonb_build_object('ok', true, 'decision', 'kept', 'credits_cents', v_bal);
end $$;

-- ---------------------------------------------------------------- customer: add funds / cash out requests
create or replace function public.rips_request(p_token text, p_kind text, p_amount bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_req bigint; v_fee bigint := 0;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_kind not in ('add','cashout') then return jsonb_build_object('ok', false, 'error', 'Bad request.'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if exists (select 1 from public.rips_requests where customer_id = v_id and status = 'pending') then
    return jsonb_build_object('ok', false, 'error', 'You already have a request waiting for staff.'); end if;
  if p_kind = 'add' then
    if p_amount is null or p_amount < 100 or p_amount > 500000 then return jsonb_build_object('ok', false, 'error', 'Enter an amount from $1 to $5,000.'); end if;
  else
    if p_amount is null or p_amount < 200 then return jsonb_build_object('ok', false, 'error', 'The smallest cash out is $2.00.'); end if;
    if p_amount > c.credits_cents then return jsonb_build_object('ok', false, 'error', 'You do not have that many credits.'); end if;
    if exists (select 1 from public.rips_pulls where customer_id = v_id and decision = 'pending') then
      return jsonb_build_object('ok', false, 'error', 'Choose keep or sell on your open pulls first.'); end if;
    v_fee := public.rips_fee(p_amount);
  end if;
  insert into public.rips_requests (customer_id, kind, amount_cents, fee_cents, is_test) values (v_id, p_kind, p_amount, v_fee, c.is_test) returning id into v_req;
  return jsonb_build_object('ok', true, 'id', v_req, 'fee_cents', v_fee);
end $$;

create or replace function public.rips_request_cancel(p_token text, p_req bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token);
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_requests set status = 'cancelled', resolved_at = now() where id = p_req and customer_id = v_id and status = 'pending';
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_test_add(p_token text, p_amount bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if not c.is_test then return jsonb_build_object('ok', false, 'error', 'Test accounts only.'); end if;
  if p_amount is null or p_amount < 1 or p_amount > 10000000 then return jsonb_build_object('ok', false, 'error', 'Bad amount.'); end if;
  return jsonb_build_object('ok', true, 'credits_cents', public.rips_move(v_id, p_amount, 'test', 'Test money', c.staff_user, null));
end $$;

create or replace function public.rips_test_reset(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if not c.is_test then return jsonb_build_object('ok', false, 'error', 'Test accounts only.'); end if;
  delete from public.rips_pulls where customer_id = v_id;
  delete from public.rips_ledger where customer_id = v_id;
  delete from public.rips_requests where customer_id = v_id;
  update public.rips_customers set credits_cents = 0 where id = v_id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- staff
create or replace function public.rips_staff_test_session(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_u text := lower(trim(p_user)); v_id bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select id into v_id from public.rips_customers where phone = 'test:' || v_u;
  if v_id is null then
    insert into public.rips_customers (phone, name, pin_hash, is_test, staff_user) values ('test:' || v_u, 'TEST ' || v_u, '-', true, v_u) returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(v_id), 'me', public.rips_me_json(v_id));
end $$;

create or replace function public.rips_staff_state(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_games jsonb; v_cats jsonb; v_reqs jsonb; v_hand jsonb; v_set jsonb; v_tot jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(public.rips_game_json(g, true) order by g.id desc), '[]'::jsonb) into v_games from public.rips_games g where not g.deleted;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'sort', sort) order by sort, id), '[]'::jsonb) into v_cats from public.rips_categories;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'amount_cents', r.amount_cents, 'fee_cents', r.fee_cents, 'is_test', r.is_test,
           'created_at', r.created_at, 'customer', c.name, 'phone', c.phone, 'credits_cents', c.credits_cents) order by r.id), '[]'::jsonb) into v_reqs
    from public.rips_requests r join public.rips_customers c on c.id = r.customer_id where r.status = 'pending';
  select coalesce(jsonb_agg(public.rips_pull_json(p) || jsonb_build_object('customer', c.name, 'phone', c.phone, 'game', g.name) order by p.id), '[]'::jsonb) into v_hand
    from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id join public.rips_games g on g.id = p.game_id
    where p.decision = 'kept' and p.delivered_at is null;
  select jsonb_build_object('public_open', public_open, 'split', split) into v_set from public.rips_settings where id = 1;
  select jsonb_build_object(
      'credits_owed_cents', (select coalesce(sum(credits_cents),0) from public.rips_customers where not is_test),
      'customers', (select count(*) from public.rips_customers where not is_test),
      'loaded_cents', (select coalesce(sum(delta_cents),0) from public.rips_ledger where kind = 'load' and not is_test),
      'cashed_out_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'cashout' and not is_test),
      'fees_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'fee' and not is_test),
      'by_method', (select coalesce(jsonb_object_agg(method, amt), '{}'::jsonb) from (select coalesce(method,'?') as method, sum(delta_cents) as amt
                      from public.rips_ledger where kind in ('load','cashout') and not is_test group by 1) m)
    ) into v_tot;
  return jsonb_build_object('ok', true, 'games', v_games, 'categories', v_cats, 'requests', v_reqs, 'handover', v_hand, 'settings', v_set, 'totals', v_tot);
end $$;

-- light poll for the "request waiting" badge on every staff device
create or replace function public.rips_staff_queue_count(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  return jsonb_build_object('ok', true,
    'requests', (select count(*) from public.rips_requests where status = 'pending'),
    'handover', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null));
end $$;

create or replace function public.rips_staff_category_save(p_user text, p_pass text, p_id bigint, p_name text, p_active boolean) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := trim(coalesce(p_name,''));
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v_name) < 2 or length(v_name) > 30 then return jsonb_build_object('ok', false, 'error', 'Enter a category name.'); end if;
  if exists (select 1 from public.rips_categories where lower(name) = lower(v_name) and id is distinct from p_id) then return jsonb_build_object('ok', false, 'error', 'That category already exists.'); end if;
  if p_id is null then insert into public.rips_categories (name, sort, active) values (v_name, (select coalesce(max(sort),0)+1 from public.rips_categories), coalesce(p_active, true));
  else update public.rips_categories set name = v_name, active = coalesce(p_active, active) where id = p_id; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_staff_game_save(p_user text, p_pass text, p_game jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := nullif(p_game->>'id','')::bigint; v_name text := trim(coalesce(p_game->>'name','')); v_seed text; g public.rips_games;
  v_status text := coalesce(p_game->>'status','draft'); v_rev text[];
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter a pack name.'); end if;
  if v_status not in ('draft','live','paused') then return jsonb_build_object('ok', false, 'error', 'Bad status.'); end if;
  select coalesce(array_agg(x), array[]::text[]) into v_rev from jsonb_array_elements_text(coalesce(p_game->'reveals','[]'::jsonb)) x where x in ('reel','wheel','pick','vault');
  if array_length(v_rev, 1) is null then v_rev := array['reel','wheel','pick','vault']; end if;
  if v_id is null then
    v_seed := encode(extensions.gen_random_bytes(32), 'hex');
    insert into public.rips_games (category_id, name, art_url, house_pct, rate_pcm, status, reveals, server_seed, seed_hash, created_by)
      values (nullif(p_game->>'category_id','')::bigint, v_name, coalesce(p_game->>'art_url',''),
              least(95, greatest(0, coalesce((p_game->>'house_pct')::int, 50))), least(500, greatest(1, coalesce((p_game->>'rate_pcm')::int, 200))),
              'draft', v_rev, v_seed, public.rips_sha(v_seed), lower(trim(p_user))) returning id into v_id;
  else
    perform 1 from public.rips_games where id = v_id and not deleted for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
    update public.rips_games set category_id = nullif(p_game->>'category_id','')::bigint, name = v_name, art_url = coalesce(p_game->>'art_url', art_url),
           house_pct = least(95, greatest(0, coalesce((p_game->>'house_pct')::int, house_pct))),
           rate_pcm = least(500, greatest(1, coalesce((p_game->>'rate_pcm')::int, rate_pcm))), reveals = v_rev where id = v_id;
  end if;
  perform public.rips_reprice(v_id);
  select * into g from public.rips_games where id = v_id;
  if v_status = 'live' then
    if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'Add at least one non-grail card before going live.', 'game', public.rips_game_json(g, true)); end if;
    if g.art_url = '' then return jsonb_build_object('ok', false, 'error', 'Add pack art before going live.', 'game', public.rips_game_json(g, true)); end if;
  end if;
  update public.rips_games set status = v_status where id = v_id returning * into g;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

create or replace function public.rips_staff_game_delete(p_user text, p_pass text, p_game bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if exists (select 1 from public.rips_pulls where game_id = p_game and not is_test and decision = 'pending') then
    return jsonb_build_object('ok', false, 'error', 'A customer still has an undecided pull from this pack.'); end if;
  update public.rips_games set deleted = true, status = 'paused' where id = p_game;
  return jsonb_build_object('ok', true);
end $$;

-- add / edit / remove a card; always re-prices the pack
create or replace function public.rips_staff_card_save(p_user text, p_pass text, p_card jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := nullif(p_card->>'id','')::bigint; v_game bigint := nullif(p_card->>'game_id','')::bigint; g public.rips_games;
  v_val int := (p_card->>'value_cents')::int; v_tier text := p_card->>'tier'; v_bb int := coalesce((p_card->>'buyback_pct')::int, 80); v_qty int := coalesce((p_card->>'qty')::int, 1);
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if v_id is not null then select game_id into v_game from public.rips_cards where id = v_id; end if;
  perform 1 from public.rips_games where id = v_game and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  if coalesce((p_card->>'delete')::boolean, false) then
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'Card not found.'); end if;
    update public.rips_cards set deleted = true, qty = 0 where id = v_id;
  else
    if v_val is null or v_val < 1 or v_val > 100000000 then return jsonb_build_object('ok', false, 'error', 'Enter the card value.'); end if;
    if v_tier not in ('floor','mid','legendary','grand') then return jsonb_build_object('ok', false, 'error', 'Pick a tier.'); end if;
    if v_bb < 0 or v_bb > 100 then return jsonb_build_object('ok', false, 'error', 'Buyback must be 0 to 100 percent.'); end if;
    if v_qty < 0 or v_qty > 100000 then return jsonb_build_object('ok', false, 'error', 'Bad quantity.'); end if;
    if coalesce(trim(p_card->>'photo_url'),'') = '' then return jsonb_build_object('ok', false, 'error', 'Add a photo of the card.'); end if;
    if v_id is null then
      insert into public.rips_cards (game_id, name, photo_url, value_cents, tier, buyback_pct, qty)
        values (v_game, left(trim(coalesce(p_card->>'name','')), 60), p_card->>'photo_url', v_val, v_tier, v_bb, v_qty);
    else
      update public.rips_cards set name = left(trim(coalesce(p_card->>'name','')), 60), photo_url = p_card->>'photo_url', value_cents = v_val,
             tier = v_tier, buyback_pct = v_bb, qty = v_qty where id = v_id;
    end if;
  end if;
  perform public.rips_reprice(v_game);
  select * into g from public.rips_games where id = v_game;
  if g.price_cents <= 0 and g.status = 'live' then update public.rips_games set status = 'paused' where id = v_game returning * into g; end if;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

-- money in / out of a customer's credits, mirrored into the live show (if any) under the House Rips split
create or replace function public.rips_show_post(p_dir int, p_amount bigint, p_method text, p_staff text) returns void language plpgsql security definer set search_path = public as $$
declare v_show bigint; v_split jsonb; v_group text := gen_random_uuid()::text; v_left bigint := p_amount; v_tot int; v_p text; v_share bigint; v_ps text[];
begin
  if p_amount <= 0 then return; end if;
  select id into v_show from public.live_shows where status = 'live' order by id desc limit 1 for share;
  if v_show is null then return; end if;
  select split into v_split from public.rips_settings where id = 1;
  select coalesce(array_agg(k order by ord), array[]::text[]) into v_ps
    from unnest(array['hailey','manny','reggie']) with ordinality as u(k, ord) where coalesce((v_split->>k)::int, 0) > 0;
  if array_length(v_ps, 1) is null then v_ps := array['reggie']; v_split := '{"reggie":100}'::jsonb; end if;
  select sum((v_split->>k)::int) into v_tot from unnest(v_ps) k;
  for i in 1..array_length(v_ps, 1) loop
    v_p := v_ps[i];
    if i = array_length(v_ps, 1) then v_share := v_left;          -- last person takes the remainder, so every cent is assigned
    else v_share := floor(p_amount * (v_split->>v_p)::int / v_tot::numeric)::bigint; end if;
    v_left := v_left - v_share;
    if v_share > 0 then
      insert into public.show_entries (show_id, pay_form, person, direction, amount_cents, photo_url, created_by, txn_group)
        values (v_show, p_method, v_p, p_dir, v_share::int, 'https://houseofcardsftwalton.com/houserips/icon-512.png', 'houserips:' || p_staff, v_group);
    end if;
  end loop;
end $$;

create or replace function public.rips_staff_request_resolve(p_user text, p_pass text, p_req bigint, p_accept boolean, p_method text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.rips_requests; c public.rips_customers; v_u text := lower(trim(p_user)); v_bal bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into r from public.rips_requests where id = p_req for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Request not found.'); end if;
  if r.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'Already handled by ' || coalesce(r.staff, 'someone else') || '.'); end if;
  if not coalesce(p_accept, false) then
    update public.rips_requests set status = 'denied', staff = v_u, resolved_at = now() where id = r.id;
    return jsonb_build_object('ok', true, 'status', 'denied');
  end if;
  if p_method not in ('cash','cashapp','venmo','paypal','zelle','square') then return jsonb_build_object('ok', false, 'error', 'Choose how it was paid.'); end if;
  select * into c from public.rips_customers where id = r.customer_id for update;
  if r.kind = 'add' then
    v_bal := public.rips_move(c.id, r.amount_cents, 'load', 'Added funds', v_u, p_method);
    if not r.is_test then perform public.rips_show_post(1, r.amount_cents, p_method, v_u); end if;
  else
    if c.credits_cents < r.amount_cents then return jsonb_build_object('ok', false, 'error', 'Customer no longer has enough credits.'); end if;
    r.fee_cents := public.rips_fee(r.amount_cents);
    v_bal := public.rips_move(c.id, -(r.amount_cents - r.fee_cents), 'cashout', 'Cash out', v_u, p_method);
    v_bal := public.rips_move(c.id, -r.fee_cents, 'fee', 'Cash out fee', v_u, null);
    if not r.is_test then perform public.rips_show_post(-1, r.amount_cents - r.fee_cents, p_method, v_u); end if;
  end if;
  update public.rips_requests set status = 'accepted', staff = v_u, method = p_method, fee_cents = r.fee_cents, resolved_at = now() where id = r.id;
  return jsonb_build_object('ok', true, 'status', 'accepted', 'credits_cents', v_bal, 'pay_out_cents', case when r.kind = 'cashout' then r.amount_cents - r.fee_cents else 0 end);
end $$;

-- staff loads credits directly for a customer standing at the table
create or replace function public.rips_staff_load(p_user text, p_pass text, p_customer bigint, p_amount bigint, p_method text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare c public.rips_customers; v_u text := lower(trim(p_user)); v_bal bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_amount is null or p_amount < 100 or p_amount > 500000 then return jsonb_build_object('ok', false, 'error', 'Enter an amount from $1 to $5,000.'); end if;
  if p_method not in ('cash','cashapp','venmo','paypal','zelle','square') then return jsonb_build_object('ok', false, 'error', 'Choose how it was paid.'); end if;
  select * into c from public.rips_customers where id = p_customer for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Customer not found.'); end if;
  v_bal := public.rips_move(c.id, p_amount, 'load', 'Added funds', v_u, p_method);
  if not c.is_test then perform public.rips_show_post(1, p_amount, p_method, v_u); end if;
  return jsonb_build_object('ok', true, 'credits_cents', v_bal);
end $$;

create or replace function public.rips_staff_deliver(p_user text, p_pass text, p_pull bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_pulls set delivered_at = now(), delivered_by = lower(trim(p_user)) where id = p_pull and decision = 'kept' and delivered_at is null;
  if not found then return jsonb_build_object('ok', false, 'error', 'Already handed over.'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_staff_customers(p_user text, p_pass text, p_q text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_q text := lower(trim(coalesce(p_q,''))); v jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'credits_cents', credits_cents, 'is_test', is_test,
           'locked', locked_until is not null and locked_until > now(), 'created_at', created_at) order by name), '[]'::jsonb) into v
    from (select * from public.rips_customers where not is_test and (v_q = '' or lower(name) like '%' || v_q || '%' or phone like '%' || regexp_replace(v_q, '\D', '', 'g') || '%' and regexp_replace(v_q, '\D', '', 'g') <> '')
          order by name limit 50) c;
  return jsonb_build_object('ok', true, 'customers', v);
end $$;

-- owner backup: reset a customer's PIN when they cannot get back in (signs them out everywhere)
create or replace function public.rips_staff_reset_pin(p_user text, p_pass text, p_customer bigint, p_pin text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if coalesce(p_pin,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  update public.rips_customers set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), fails = 0, locked_until = null where id = p_customer and not is_test;
  if not found then return jsonb_build_object('ok', false, 'error', 'Customer not found.'); end if;
  delete from public.rips_sessions where customer_id = p_customer;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_staff_settings(p_user text, p_pass text, p_open boolean, p_split jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_r int; v_m int; v_h int;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_split is not null then
    v_r := coalesce((p_split->>'reggie')::int,0); v_m := coalesce((p_split->>'manny')::int,0); v_h := coalesce((p_split->>'hailey')::int,0);
    if v_r < 0 or v_m < 0 or v_h < 0 or v_r + v_m + v_h <> 100 then return jsonb_build_object('ok', false, 'error', 'The split must add up to 100 percent.'); end if;
    update public.rips_settings set split = jsonb_build_object('reggie', v_r, 'manny', v_m, 'hailey', v_h) where id = 1;
  end if;
  if p_open is not null then update public.rips_settings set public_open = p_open where id = 1; end if;
  return jsonb_build_object('ok', true);
end $$;

-- publish the old seed (so past pulls can be verified) and start a new one
create or replace function public.rips_staff_rotate_seed(p_user text, p_pass text, p_game bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare g public.rips_games; v_seed text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.rips_games where id = p_game for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  insert into public.rips_seed_log (game_id, server_seed, seed_hash, first_nonce, last_nonce) values (g.id, g.server_seed, g.seed_hash, g.seed_first_nonce, g.nonce);
  update public.rips_games set server_seed = v_seed, seed_hash = public.rips_sha(v_seed), seed_first_nonce = g.nonce + 1 where id = g.id;
  return jsonb_build_object('ok', true);
end $$;

-- anyone signed in can read revealed seeds to verify old pulls
create or replace function public.rips_seeds(p_token text, p_game bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if public.rips_cust(p_token) is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('server_seed', server_seed, 'seed_hash', seed_hash, 'first_nonce', first_nonce, 'last_nonce', last_nonce,
           'revealed_at', revealed_at) order by id desc), '[]'::jsonb) into v from public.rips_seed_log where game_id = p_game;
  return jsonb_build_object('ok', true, 'seeds', v);
end $$;

-- lock everything down: only the public entry points are callable
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'rips\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('rips_signup','rips_login','rips_logout','rips_change_pin','rips_state','rips_history','rips_buy','rips_decide','rips_request',
                     'rips_request_cancel','rips_test_add','rips_test_reset','rips_seeds')
       or f.proname like 'rips\_staff\_%' then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    end if;
  end loop;
end $$;
