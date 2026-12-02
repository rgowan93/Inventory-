-- House Rips: (1) redeem by mail: shipping orders paid by Cash App, confirmed by staff, tracked to delivery;
-- (2) send a pack: buy a pack for someone else and share a link; (3) open up to 50 packs at a time.
-- Safe to run more than once.
alter table public.rips_requests drop constraint if exists rips_requests_kind_check;
alter table public.rips_requests add constraint rips_requests_kind_check check (kind in ('add', 'cashout', 'ship'));

create table if not exists public.rips_ship_orders (
  id bigint generated always as identity primary key,
  customer_id bigint not null references public.rips_customers(id),
  request_id bigint references public.rips_requests(id),
  first_name text not null, last_name text not null, addr1 text not null, addr2 text, city text not null, state text not null, zip text not null,
  total_cents int not null,
  status text not null default 'payment',          -- payment (waiting for staff to confirm the Cash App payment), pending_shipment, in_transit, delivered, cancelled
  is_test boolean not null default false,
  carrier text, tracking text, note text,
  paid_by text, pay_method text, shipped_by text, delivered_by text,
  created_at timestamptz not null default now(), paid_at timestamptz, shipped_at timestamptz, delivered_at timestamptz
);
alter table public.rips_pulls add column if not exists ship_order_id bigint;
alter table public.rips_pulls add column if not exists ship_fee_cents int;
create index if not exists rips_pulls_ship_idx on public.rips_pulls (ship_order_id) where ship_order_id is not null;
create index if not exists rips_ship_orders_cust on public.rips_ship_orders (customer_id);

create table if not exists public.rips_gifts (
  id bigint generated always as identity primary key,
  code text not null unique,
  sender_id bigint not null references public.rips_customers(id),
  game_id bigint not null references public.rips_games(id),
  price_cents int not null,
  klass text not null default 'real',
  status text not null default 'sent',             -- sent (link not used yet), claimed (in someone's account), opened, cancelled (taken back, refunded)
  claimed_by bigint references public.rips_customers(id), claimed_at timestamptz, opened_at timestamptz, pull_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists rips_gifts_sender on public.rips_gifts (sender_id);
create index if not exists rips_gifts_claimed on public.rips_gifts (claimed_by) where status = 'claimed';
alter table public.rips_ship_orders enable row level security;
alter table public.rips_gifts enable row level security;
revoke all on public.rips_ship_orders, public.rips_gifts from public, anon, authenticated;

-- shipping per card, by the card's value
create or replace function public.rips_ship_fee(p_value int) returns int language sql immutable as $$
  select case when p_value < 5100 then 672 when p_value <= 20000 then 972 when p_value <= 50000 then 1472 else 2972 end $$;

create or replace function public.rips_ship_orders_json(p_customer bigint) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'first_name', o.first_name, 'last_name', o.last_name, 'addr1', o.addr1, 'addr2', o.addr2, 'city', o.city,
           'state', o.state, 'zip', o.zip, 'total_cents', o.total_cents, 'carrier', o.carrier, 'tracking', o.tracking, 'request_id', o.request_id, 'is_test', o.is_test,
           'created_at', o.created_at, 'paid_at', o.paid_at, 'shipped_at', o.shipped_at, 'delivered_at', o.delivered_at,
           'customer', c.name, 'phone', c.phone, 'email', c.email,
           'cards', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.card_name, 'photo_url', p.photo_url, 'tier', p.tier, 'value_cents', p.value_cents, 'fee_cents', p.ship_fee_cents) order by p.value_cents desc, p.id), '[]'::jsonb)
                       from public.rips_pulls p where p.ship_order_id = o.id)) order by o.id desc), '[]'::jsonb)
    from public.rips_ship_orders o join public.rips_customers c on c.id = o.customer_id
   where case when p_customer is null then o.status in ('payment', 'pending_shipment', 'in_transit') or (o.status = 'delivered' and o.delivered_at > now() - interval '14 days')
              else o.customer_id = p_customer and o.status <> 'cancelled' and o.created_at > now() - interval '180 days' end $$;

-- put the cards of an order back in My Cards (payment denied or the customer cancelled before paying)
create or replace function public.rips_ship_release(p_order bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_order is null then return; end if;
  update public.rips_pulls set ship_order_id = null, ship_fee_cents = null, redeem_at = null where ship_order_id = p_order and delivered_at is null;
  update public.rips_ship_orders set status = 'cancelled' where id = p_order and status = 'payment';
end $$;

-- the customer finalises a shipment: address + the cards they chose. Creates the order and a payment request for staff to confirm.
create or replace function public.rips_ship_create(p_token text, p_pulls jsonb, p_first text, p_last text, p_addr1 text, p_addr2 text, p_city text, p_state text, p_zip text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_ids bigint[]; v_n int; v_total int; v_order bigint; v_req bigint;
  v_first text := left(btrim(coalesce(p_first, '')), 40); v_last text := left(btrim(coalesce(p_last, '')), 40); v_a1 text := left(btrim(coalesce(p_addr1, '')), 100);
  v_a2 text := nullif(left(btrim(coalesce(p_addr2, '')), 100), ''); v_city text := left(btrim(coalesce(p_city, '')), 60); v_state text := upper(left(btrim(coalesce(p_state, '')), 20)); v_zip text := btrim(coalesce(p_zip, ''));
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if c.is_beta then return jsonb_build_object('ok', false, 'error', 'Beta accounts cannot redeem cards.'); end if;
  if exists (select 1 from public.rips_requests where customer_id = v_id and status = 'pending') then return jsonb_build_object('ok', false, 'error', 'You already have a request waiting for staff. Finish or cancel it first.'); end if;
  if length(v_first) < 1 or length(v_last) < 1 then return jsonb_build_object('ok', false, 'error', 'Enter your first and last name.'); end if;
  if length(v_a1) < 4 or length(v_city) < 2 or length(v_state) < 2 then return jsonb_build_object('ok', false, 'error', 'Enter your full shipping address.'); end if;
  if v_zip !~ '^\d{5}(-\d{4})?$' then return jsonb_build_object('ok', false, 'error', 'Enter a 5-digit ZIP code.'); end if;
  select array_agg(distinct x::bigint) into v_ids from jsonb_array_elements_text(coalesce(p_pulls, '[]'::jsonb)) x where x ~ '^\d+$';
  if v_ids is null or array_length(v_ids, 1) > 100 then return jsonb_build_object('ok', false, 'error', 'Choose the cards you want shipped.'); end if;
  select count(*), coalesce(sum(public.rips_ship_fee(value_cents)), 0) into v_n, v_total from public.rips_pulls
   where id = any(v_ids) and customer_id = v_id and decision = 'kept' and delivered_at is null and redeem_at is null and ship_order_id is null;
  if v_n <> array_length(v_ids, 1) then return jsonb_build_object('ok', false, 'error', 'One of those cards is no longer available to ship. Check your cart.'); end if;
  insert into public.rips_requests (customer_id, kind, amount_cents, fee_cents, is_test, via) values (v_id, 'ship', v_total, 0, c.is_test, 'cashapp') returning id into v_req;
  insert into public.rips_ship_orders (customer_id, request_id, first_name, last_name, addr1, addr2, city, state, zip, total_cents, is_test)
    values (v_id, v_req, v_first, v_last, v_a1, v_a2, v_city, v_state, v_zip, v_total, c.is_test) returning id into v_order;
  update public.rips_pulls set ship_order_id = v_order, ship_fee_cents = public.rips_ship_fee(value_cents), redeem_at = now() where id = any(v_ids);
  return jsonb_build_object('ok', true, 'order', v_order, 'request', v_req, 'total_cents', v_total, 'cards', v_n);
end $$;

create or replace function public.rips_request_cancel(p_token text, p_req bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v_kind text;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_requests set status = 'cancelled', resolved_at = now() where id = p_req and customer_id = v_id and status = 'pending' returning kind into v_kind;
  if v_kind = 'ship' then perform public.rips_ship_release((select id from public.rips_ship_orders where request_id = p_req)); end if;
  return jsonb_build_object('ok', true);
end $$;

-- staff: enter or fix the tracking number (order goes to "in transit"), or mark it delivered
create or replace function public.rips_staff_ship(p_user text, p_pass text, p_order bigint, p_action text, p_carrier text default null, p_tracking text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.rips_ship_orders; v_u text := lower(trim(p_user)); v_trk text := upper(regexp_replace(coalesce(p_tracking, ''), '[^A-Za-z0-9]', '', 'g')); v_car text := lower(btrim(coalesce(p_carrier, '')));
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into o from public.rips_ship_orders where id = p_order for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Order not found.'); end if;
  if p_action = 'ship' then
    if o.status not in ('pending_shipment', 'in_transit') then return jsonb_build_object('ok', false, 'error', 'This order is not ready to ship.'); end if;
    if v_car not in ('usps', 'ups', 'fedex', 'other') then return jsonb_build_object('ok', false, 'error', 'Choose the carrier.'); end if;
    if length(v_trk) < 8 or length(v_trk) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter the tracking number.'); end if;
    update public.rips_ship_orders set status = 'in_transit', carrier = v_car, tracking = v_trk, shipped_at = coalesce(shipped_at, now()), shipped_by = v_u where id = o.id;
  elsif p_action = 'deliver' then
    if o.status <> 'in_transit' then return jsonb_build_object('ok', false, 'error', 'Enter the tracking number first.'); end if;
    update public.rips_ship_orders set status = 'delivered', delivered_at = now(), delivered_by = v_u where id = o.id;
    update public.rips_pulls set delivered_at = now(), delivered_by = v_u where ship_order_id = o.id and delivered_at is null;
  else return jsonb_build_object('ok', false, 'error', 'Bad action.'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ send a pack
create or replace function public.rips_gifts_json(p_customer bigint) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'inbox', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'game_id', f.game_id, 'game', g.name, 'from', public.rips_short_name(s.name)) order by f.id), '[]'::jsonb)
                from public.rips_gifts f join public.rips_games g on g.id = f.game_id join public.rips_customers s on s.id = f.sender_id where f.claimed_by = p_customer and f.status = 'claimed'),
    'sent', (select coalesce(jsonb_agg(x order by (x->>'id')::bigint desc), '[]'::jsonb) from (
               select jsonb_build_object('id', f.id, 'code', case when f.status = 'sent' then f.code else null end, 'game', g.name, 'price_cents', f.price_cents, 'status', f.status,
                        'to', public.rips_short_name(r.name), 'created_at', f.created_at) as x
                 from public.rips_gifts f join public.rips_games g on g.id = f.game_id left join public.rips_customers r on r.id = f.claimed_by
                where f.sender_id = p_customer and f.status <> 'cancelled' order by f.id desc limit 30) q)) $$;

create or replace function public.rips_gift_buy(p_token text, p_game bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; g public.rips_games; v_code text; v_abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; v_gift bigint; v_bal bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  select * into g from public.rips_games where id = p_game and not deleted and standard;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  if g.status <> 'live' and not c.is_test then return jsonb_build_object('ok', false, 'error', 'This pack is not available right now.'); end if;
  if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'This pack is not priced yet.'); end if;
  if c.credits_cents < g.price_cents then return jsonb_build_object('ok', false, 'error', 'Not enough credits.'); end if;
  if (select count(*) from public.rips_gifts where sender_id = v_id and status = 'sent') >= 20 then return jsonb_build_object('ok', false, 'error', 'You have 20 gift packs waiting to be claimed. Take one back or wait until they are opened.'); end if;
  loop
    b := extensions.gen_random_bytes(12); v_code := '';
    for i in 0..11 loop v_code := v_code || substr(v_abc, 1 + (get_byte(b, i) % length(v_abc)), 1); end loop;
    exit when not exists (select 1 from public.rips_gifts where code = v_code);
  end loop;
  insert into public.rips_gifts (code, sender_id, game_id, price_cents, klass) values (v_code, v_id, g.id, g.price_cents, public.rips_klass(c)) returning id into v_gift;
  v_bal := public.rips_move(v_id, -g.price_cents::bigint, 'buy', 'Gift pack: ' || g.name, null, null);
  if not c.is_test then update public.rips_customers set locked_cents = greatest(0, locked_cents - g.price_cents) where id = v_id; end if;
  return jsonb_build_object('ok', true, 'id', v_gift, 'code', v_code, 'credits_cents', v_bal);
end $$;

-- the sender takes back a pack nobody has claimed yet: full refund
create or replace function public.rips_gift_cancel(p_token text, p_gift bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); f public.rips_gifts;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_gifts set status = 'cancelled' where id = p_gift and sender_id = v_id and status = 'sent' returning * into f;
  if not found then return jsonb_build_object('ok', false, 'error', 'That pack was already claimed.'); end if;
  return jsonb_build_object('ok', true, 'credits_cents', public.rips_move(v_id, f.price_cents, 'refund', 'Gift pack taken back', null, null));
end $$;

-- shown before sign-in: what the link is for, and the sender's referral code for a new sign-up
create or replace function public.rips_gift_peek(p_code text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare f public.rips_gifts; g public.rips_games; s public.rips_customers;
begin
  select * into f from public.rips_gifts where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then return jsonb_build_object('ok', false, 'error', 'This gift link is not valid.'); end if;
  if f.status <> 'sent' then return jsonb_build_object('ok', false, 'error', case when f.status = 'cancelled' then 'This gift pack was taken back by the sender.' else 'This gift pack has already been claimed.' end); end if;
  select * into g from public.rips_games where id = f.game_id; select * into s from public.rips_customers where id = f.sender_id;
  return jsonb_build_object('ok', true, 'game', g.name, 'art_url', g.art_url, 'art_style', g.art_style, 'from', public.rips_short_name(s.name),
           'ref_code', case when f.klass = 'real' then s.ref_code else null end);
end $$;

create or replace function public.rips_gift_claim(p_token text, p_code text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; f public.rips_gifts;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id;
  select * into f from public.rips_gifts where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'This gift link is not valid.'); end if;
  if f.status <> 'sent' then return jsonb_build_object('ok', false, 'error', case when f.claimed_by = v_id then 'This pack is already in your account.' when f.status = 'cancelled' then 'This gift pack was taken back by the sender.' else 'This gift pack has already been claimed.' end, 'mine', f.claimed_by = v_id); end if;
  if f.sender_id = v_id then return jsonb_build_object('ok', false, 'error', 'This is a pack you sent. Share the link with a friend, or take it back for a refund.'); end if;
  if f.klass <> public.rips_klass(c) then return jsonb_build_object('ok', false, 'error', 'This gift pack was sent from a test account and can only be opened by another test or beta account.'); end if;
  update public.rips_gifts set status = 'claimed', claimed_by = v_id, claimed_at = now() where id = f.id;
  return jsonb_build_object('ok', true, 'id', f.id, 'game_id', f.game_id, 'game', (select name from public.rips_games where id = f.game_id),
           'from', (select public.rips_short_name(name) from public.rips_customers where id = f.sender_id));
end $$;

-- open a gift pack: one normal engine pull, already paid for by the sender
create or replace function public.rips_gift_open(p_token text, p_gift bigint, p_client_seed text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; f public.rips_gifts; g public.rips_games; p public.rips_pulls; v_seed text;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  select * into f from public.rips_gifts where id = p_gift and claimed_by = v_id and status = 'claimed' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'That gift pack is not waiting in your account.'); end if;
  select * into g from public.rips_games where id = f.game_id and not deleted;
  if not found then return jsonb_build_object('ok', false, 'error', 'This pack is no longer available. Ask the sender to contact House of Cards.'); end if;
  v_seed := left(regexp_replace(coalesce(p_client_seed, ''), '[^A-Za-z0-9_-]', '', 'g'), 40); if v_seed = '' then v_seed := 'houserips'; end if;
  p := public.rips_battle_pull(v_id, g.id, v_seed, f.price_cents, null);
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'This pack has no cards right now. Try again later.'); end if;
  update public.rips_gifts set status = 'opened', opened_at = now(), pull_id = p.id where id = f.id;
  select * into g from public.rips_games where id = g.id;
  return jsonb_build_object('ok', true, 'pulls', jsonb_build_array(public.rips_pull_json(p)), 'credits_cents', c.credits_cents, 'bought', 1,
           'game', public.rips_game_json(g, false) || public.rips_since_json(g.id, c.is_test));
end $$;

do $do$
declare r record; q record; v_def text;
begin
  create temp table _p (fn text, a text, b text, ord serial) on commit drop;
  insert into _p (fn, a, b) values
  ('rips_buy', $a$if p_qty is null or p_qty < 1 or p_qty > 10 then return jsonb_build_object('ok', false, 'error', 'Choose 1 to 10 packs.'); end if;$a$,
               $a$if p_qty is null or p_qty < 1 or p_qty > 50 then return jsonb_build_object('ok', false, 'error', 'Choose 1 to 50 packs.'); end if;$a$),
  ('rips_pull_json', $a$'redeem', p.redeem_at is not null,$a$, $a$'redeem', p.redeem_at is not null, 'ship_order', p.ship_order_id,$a$),
  ('rips_redeem', $a$where id = p_pull and customer_id = v_id and decision = 'kept' and delivered_at is null;$a$, $a$where id = p_pull and customer_id = v_id and decision = 'kept' and delivered_at is null and ship_order_id is null;$a$),
  ('rips_staff_state', $a$where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is not null;$a$, $a$where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is not null and p.ship_order_id is null;$a$),
  ('rips_staff_state', $a$'settings', v_set, 'totals', v_tot);$a$, $a$'settings', v_set, 'totals', v_tot, 'ship_orders', public.rips_ship_orders_json(null));$a$),
  ('rips_state', $a$'battle', (select jsonb_build_object('id', b.id, 'status', b.status)$a$, $a$'orders', public.rips_ship_orders_json(v_id), 'gifts', public.rips_gifts_json(v_id),
                            'battle', (select jsonb_build_object('id', b.id, 'status', b.status)$a$),
  ('rips_staff_request_resolve', $a$update public.rips_requests set status = 'denied', staff = v_u, resolved_at = now(), deny_reason = left(v_reason, 300) where id = r.id;$a$,
                                 $a$update public.rips_requests set status = 'denied', staff = v_u, resolved_at = now(), deny_reason = left(v_reason, 300) where id = r.id;
    if r.kind = 'ship' then perform public.rips_ship_release((select id from public.rips_ship_orders where request_id = r.id)); end if;$a$),
  ('rips_staff_request_resolve', $a$if r.kind = 'add' then$a$, $a$if r.kind = 'ship' then        -- shipping paid: the order moves to pending shipment, credits are not touched
    update public.rips_ship_orders set status = 'pending_shipment', paid_at = now(), paid_by = v_u, pay_method = p_method where request_id = r.id and status = 'payment';
    v_bal := c.credits_cents;
  elsif r.kind = 'add' then$a$);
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
  foreach f in array array['rips_ship_fee(int)','rips_ship_orders_json(bigint)','rips_ship_release(bigint)','rips_ship_create(text,jsonb,text,text,text,text,text,text,text)',
    'rips_staff_ship(text,text,bigint,text,text,text)','rips_gifts_json(bigint)','rips_gift_buy(text,bigint)','rips_gift_cancel(text,bigint)','rips_gift_peek(text)',
    'rips_gift_claim(text,text)','rips_gift_open(text,bigint,text)','rips_request_cancel(text,bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['rips_ship_create(text,jsonb,text,text,text,text,text,text,text)','rips_staff_ship(text,text,bigint,text,text,text)','rips_gift_buy(text,bigint)',
    'rips_gift_cancel(text,bigint)','rips_gift_peek(text)','rips_gift_claim(text,text)','rips_gift_open(text,bigint,text)','rips_request_cancel(text,bigint)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
