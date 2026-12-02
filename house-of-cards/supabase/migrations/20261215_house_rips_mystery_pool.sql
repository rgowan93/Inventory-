-- House Rips: MYSTERY POOL. Staff load prizes (singles, sealed, slabs, plush, merch) into price tiers per category.
-- The customer buys a tier, plays the crane machine and gets one prize from that tier. The prize is stored like a card:
-- sell it back (the percentage is set per tier), keep it, or have it shipped.
-- Safe to run more than once.
alter table public.rips_games add column if not exists pool boolean not null default false;
alter table public.rips_pulls alter column card_id drop not null;
alter table public.rips_pulls add column if not exists prize_id bigint;
alter table public.rips_pulls add column if not exists prize_kind text;

create table if not exists public.rips_prizes (
  id bigint generated always as identity primary key,
  category_id bigint not null references public.rips_categories(id),
  tier_cents int not null,
  name text not null default '',
  photo_url text not null default '',
  kind text not null default 'single' check (kind in ('single', 'sealed', 'slab', 'plush', 'merch')),
  value_cents int not null check (value_cents > 0),
  qty int not null default 1 check (qty >= 0),
  deleted boolean not null default false,
  created_by text, created_at timestamptz not null default now()
);
create index if not exists rips_prizes_tier on public.rips_prizes (category_id, tier_cents) where not deleted;
-- sell-back percentage for each price tier
create table if not exists public.rips_pool_rates (tier_cents int primary key, buyback_pct int not null check (buyback_pct between 0 and 100));
alter table public.rips_prizes enable row level security;
alter table public.rips_pool_rates enable row level security;
revoke all on public.rips_prizes, public.rips_pool_rates from public, anon, authenticated;

-- $5, $10, $25, $50, $100, then every $50 up to $2,000
create or replace function public.rips_pool_tier_ok(p int) returns boolean language sql immutable as $$
  select p in (500, 1000, 2500, 5000, 10000) or (p >= 15000 and p <= 200000 and p % 5000 = 0) $$;
create or replace function public.rips_pool_pct(p_tier int) returns int language sql stable security definer set search_path = public as $$
  select coalesce((select buyback_pct from public.rips_pool_rates where tier_cents = p_tier),
                  case when p_tier <= 500 then 60 when p_tier <= 1000 then 65 when p_tier <= 2500 then 70 when p_tier <= 5000 then 75 when p_tier <= 10000 then 80 else 85 end) $$;

-- the hidden "pack" that a category's pool prizes are filed under, so storage, sell-back, shipping and totals all work as they do for cards
create or replace function public.rips_pool_game(p_category bigint) returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v bigint; v_seed text;
begin
  select id into v from public.rips_games where pool and category_id = p_category and not deleted limit 1;
  if v is not null then return v; end if;
  v_seed := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.rips_games (category_id, name, status, standard, battle, pool, reveals, server_seed, seed_hash, created_by, price_cents)
    values (p_category, 'Mystery Pool · ' || (select name from public.rips_categories where id = p_category), 'live', false, false, true, array['reel'], v_seed, encode(extensions.digest(v_seed, 'sha256'), 'hex'), 'system', 0)
    returning id into v;
  return v;
end $$;

-- what a customer sees: every tier that has prizes, with the prizes inside (cheaper prizes are more likely)
create or replace function public.rips_pool_home(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v jsonb;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('category_id', t.category_id, 'tier_cents', t.tier_cents, 'buyback_pct', public.rips_pool_pct(t.tier_cents), 'count', t.n, 'top_cents', t.top,
           'prizes', t.prizes) order by t.category_id, t.tier_cents), '[]'::jsonb) into v
    from (select category_id, tier_cents, count(*) as n, max(value_cents) as top,
                 jsonb_agg(jsonb_build_object('id', id, 'name', name, 'photo_url', photo_url, 'kind', kind, 'value_cents', value_cents) order by value_cents desc, id) as prizes
            from public.rips_prizes where not deleted and qty > 0 group by category_id, tier_cents) t
    join public.rips_categories c on c.id = t.category_id and c.active;
  return jsonb_build_object('ok', true, 'tiers', v, 'credits_cents', (select credits_cents from public.rips_customers where id = v_id));
end $$;

-- buy one play of a tier: the prize is decided here, the crane machine only shows it
create or replace function public.rips_pool_play(p_token text, p_category bigint, p_tier int) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_game bigint; z public.rips_prizes; v_pick public.rips_prizes; v_tw numeric; v_roll numeric; v_acc numeric := 0;
  p public.rips_pulls; v_bal bigint; v_tier text; v_pct int;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if not public.rips_pool_tier_ok(p_tier) or not exists (select 1 from public.rips_categories where id = p_category and active) then return jsonb_build_object('ok', false, 'error', 'That pool is not available.'); end if;
  if c.credits_cents < p_tier then return jsonb_build_object('ok', false, 'error', 'Not enough credits.'); end if;
  perform 1 from public.rips_prizes where category_id = p_category and tier_cents = p_tier and not deleted and qty > 0 for update;
  select coalesce(sum(public.rips_w(value_cents)), 0) into v_tw from public.rips_prizes where category_id = p_category and tier_cents = p_tier and not deleted and qty > 0;
  if v_tw <= 0 then return jsonb_build_object('ok', false, 'error', 'This pool is empty right now. Pick another tier.'); end if;
  v_roll := (('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint)::numeric / 281474976710656 * v_tw;
  for z in select * from public.rips_prizes where category_id = p_category and tier_cents = p_tier and not deleted and qty > 0 order by id loop
    v_acc := v_acc + public.rips_w(z.value_cents); v_pick := z; exit when v_roll < v_acc;        -- cheaper prizes carry more weight
  end loop;
  v_game := public.rips_pool_game(p_category); v_pct := public.rips_pool_pct(p_tier);
  v_tier := case when v_pick.value_cents >= p_tier::bigint * 10 then 'grand' when v_pick.value_cents >= p_tier::bigint * 3 then 'legendary' when v_pick.value_cents >= p_tier then 'mid' else 'floor' end;
  insert into public.rips_pulls (game_id, customer_id, puller_id, card_id, prize_id, prize_kind, card_name, photo_url, tier, price_cents, value_cents, buyback_cents, is_test, is_beta, nonce, client_seed, roll_hex, grail_ppb, seed_hash)
    values (v_game, v_id, v_id, null, v_pick.id, v_pick.kind, v_pick.name, v_pick.photo_url, v_tier, p_tier, v_pick.value_cents, floor(v_pick.value_cents * v_pct / 100.0)::int, c.is_test, c.is_beta, 0, 'pool', '', 0, '')
    returning * into p;
  if not c.is_test then
    update public.rips_prizes set qty = qty - 1 where id = v_pick.id;
    update public.rips_games set sales_cents = sales_cents + p_tier, payout_cents = payout_cents + v_pick.value_cents where id = v_game;
  end if;
  v_bal := public.rips_move(v_id, -p_tier::bigint, 'buy', 'Mystery Pool ' || '$' || to_char(p_tier / 100.0, 'FM999999990.00'), null, null);
  if not c.is_test then update public.rips_customers set locked_cents = greatest(0, locked_cents - p_tier) where id = v_id; end if;
  return jsonb_build_object('ok', true, 'pull', public.rips_pull_json(p) || jsonb_build_object('kind', v_pick.kind, 'buyback_pct', v_pct), 'credits_cents', v_bal);
end $$;

-- ---- staff
create or replace function public.rips_staff_pool(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  return jsonb_build_object('ok', true,
    'prizes', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'category_id', category_id, 'tier_cents', tier_cents, 'name', name, 'photo_url', photo_url, 'kind', kind, 'value_cents', value_cents, 'qty', qty,
                 'won', (select count(*) from public.rips_pulls where prize_id = z.id and not is_test)) order by tier_cents, value_cents, id), '[]'::jsonb) from public.rips_prizes z where not deleted),
    'rates', (select coalesce(jsonb_object_agg(tier_cents, buyback_pct), '{}'::jsonb) from public.rips_pool_rates),
    'stats', (select coalesce(jsonb_agg(jsonb_build_object('category_id', category_id, 'sales_cents', sales_cents, 'payout_cents', payout_cents,
                 'plays', (select count(*) from public.rips_pulls where game_id = g.id and not is_test))), '[]'::jsonb) from public.rips_games g where pool and not deleted));
end $$;

create or replace function public.rips_staff_prize_save(p_user text, p_pass text, p_prize jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := nullif(p_prize->>'id', '')::bigint; v_cat bigint := nullif(p_prize->>'category_id', '')::bigint; v_tier int := nullif(p_prize->>'tier_cents', '')::int;
  v_val int := nullif(p_prize->>'value_cents', '')::int; v_qty int := greatest(0, coalesce(nullif(p_prize->>'qty', '')::int, 1)); v_kind text := coalesce(p_prize->>'kind', 'single');
  v_name text := left(btrim(coalesce(p_prize->>'name', '')), 80); v_photo text := coalesce(p_prize->>'photo_url', '');
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if v_cat is null or not exists (select 1 from public.rips_categories where id = v_cat) then return jsonb_build_object('ok', false, 'error', 'Choose a category.'); end if;
  if v_tier is null or not public.rips_pool_tier_ok(v_tier) then return jsonb_build_object('ok', false, 'error', 'Choose a tier: $5, $10, $25, $50, $100, or any $50 step above that.'); end if;
  if v_val is null or v_val < 1 then return jsonb_build_object('ok', false, 'error', 'Enter what the prize is worth.'); end if;
  if v_kind not in ('single', 'sealed', 'slab', 'plush', 'merch') then return jsonb_build_object('ok', false, 'error', 'Choose what kind of prize it is.'); end if;
  if length(v_name) < 1 then return jsonb_build_object('ok', false, 'error', 'Give the prize a name.'); end if;
  if v_photo <> '' and v_photo !~ '^https://' then return jsonb_build_object('ok', false, 'error', 'The photo did not upload. Try again.'); end if;
  if v_id is null then
    insert into public.rips_prizes (category_id, tier_cents, name, photo_url, kind, value_cents, qty, created_by) values (v_cat, v_tier, v_name, v_photo, v_kind, v_val, v_qty, lower(trim(p_user))) returning id into v_id;
  else
    update public.rips_prizes set category_id = v_cat, tier_cents = v_tier, name = v_name, photo_url = v_photo, kind = v_kind, value_cents = v_val, qty = v_qty where id = v_id and not deleted;
    if not found then return jsonb_build_object('ok', false, 'error', 'Prize not found.'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.rips_staff_prize_delete(p_user text, p_pass text, p_id bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_prizes set deleted = true where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_staff_pool_rate(p_user text, p_pass text, p_tier int, p_pct int) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if not public.rips_pool_tier_ok(p_tier) or p_pct is null or p_pct < 0 or p_pct > 100 then return jsonb_build_object('ok', false, 'error', 'Enter a percentage from 0 to 100.'); end if;
  insert into public.rips_pool_rates (tier_cents, buyback_pct) values (p_tier, p_pct) on conflict (tier_cents) do update set buyback_pct = excluded.buyback_pct;
  return jsonb_build_object('ok', true);
end $$;

do $do$
declare r record; q record; v_def text;
begin
  create temp table _p (fn text, a text, b text, ord serial) on commit drop;
  insert into _p (fn, a, b) values
  -- a prize that is sold back goes back into the pool
  ('rips_decide', $a$v_q := 2;   -- stock is not counted$a$, $a$v_q := 2;   -- stock is not counted
      if p.prize_id is not null then update public.rips_prizes set qty = qty + 1 where id = p.prize_id; end if;$a$),
  ('rips_auto_sell', $a$v_q := 2;   -- stock is not counted$a$, $a$v_q := 2;   -- stock is not counted
      if p.prize_id is not null then update public.rips_prizes set qty = qty + 1 where id = p.prize_id; end if;$a$),
  ('rips_beta_undo', $a$null;   -- stock is not counted$a$, $a$if p.prize_id is not null then update public.rips_prizes set qty = qty + 1 where id = p.prize_id; end if;   -- pool prizes go back$a$),
  ('rips_pull_json', $a$'ship_order', p.ship_order_id,$a$, $a$'ship_order', p.ship_order_id, 'prize', p.prize_id is not null, 'kind', p.prize_kind,$a$),
  ('rips_staff_state', $a$into v_games from public.rips_games g where not g.deleted;$a$, $a$into v_games from public.rips_games g where not g.deleted and not g.pool;$a$),
  ('rips_state', $a$'battle_on', exists (select 1 from public.rips_games where battle and not deleted and status = 'live'));$a$,
                 $a$'battle_on', exists (select 1 from public.rips_games where battle and not deleted and status = 'live'),
                            'pool_on', exists (select 1 from public.rips_prizes z join public.rips_categories k on k.id = z.category_id and k.active where not z.deleted and z.qty > 0));$a$);
  for r in select fn from _p group by fn loop
    if (select count(*) from pg_proc where proname = r.fn and pronamespace = 'public'::regnamespace) <> 1 then raise exception 'expected exactly one %', r.fn; end if;
    select pg_get_functiondef(oid) into v_def from pg_proc where proname = r.fn and pronamespace = 'public'::regnamespace;
    for q in select * from _p where fn = r.fn order by ord loop
      if position(q.b in v_def) > 0 then continue; end if;
      if position(q.a in v_def) = 0 then raise exception 'pattern not found in %: %', r.fn, left(q.a, 60); end if;
      v_def := replace(v_def, q.a, q.b);
    end loop;
    execute v_def;
  end loop;
end $do$;

do $$ declare f text; begin
  foreach f in array array['rips_pool_tier_ok(int)','rips_pool_pct(int)','rips_pool_game(bigint)','rips_pool_home(text)','rips_pool_play(text,bigint,int)','rips_staff_pool(text,text)',
    'rips_staff_prize_save(text,text,jsonb)','rips_staff_prize_delete(text,text,bigint)','rips_staff_pool_rate(text,text,int,int)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['rips_pool_home(text)','rips_pool_play(text,bigint,int)','rips_staff_pool(text,text)','rips_staff_prize_save(text,text,jsonb)','rips_staff_prize_delete(text,text,bigint)','rips_staff_pool_rate(text,text,int,int)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
