-- House Rips: add funds by card through Square (hosted checkout).
--  • OFF by default. Staff switch it on in House Rips → Settings.
--  • The customer pays the credit amount plus a card fee sized so that, after Square's
--    processing fee (percentage + fixed), the shop still receives the credit amount.
--  • Credits are added only after the Square payment is confirmed server-side (the
--    rips-square Edge Function asks Square directly). Confirming twice never credits twice.
-- The functions that create/confirm a card load are callable ONLY by the Edge Function
-- (service role), never from a browser.

alter table public.rips_settings add column if not exists card_on boolean not null default false;
alter table public.rips_settings add column if not exists card_fee_bp int not null default 330;      -- 3.30%
alter table public.rips_settings add column if not exists card_fee_fixed int not null default 30;   -- $0.30
alter table public.rips_settings add column if not exists card_min_cents int not null default 500;
alter table public.rips_settings add column if not exists card_max_cents int not null default 50000;

create table if not exists public.rips_card_loads (
  id bigserial primary key,
  customer_id bigint not null references public.rips_customers(id),
  amount_cents bigint not null check (amount_cents > 0),      -- credits the customer gets
  fee_cents bigint not null check (fee_cents >= 0),           -- card fee the customer pays on top
  total_cents bigint not null,                                -- what Square charges
  status text not null default 'pending',                     -- pending | paid
  square_order_id text, square_link_id text, square_payment_id text,
  actual_fee_cents bigint,                                    -- what Square really kept
  created_at timestamptz not null default now(), paid_at timestamptz
);
create index if not exists rips_card_loads_cust on public.rips_card_loads(customer_id, id desc);
alter table public.rips_card_loads enable row level security;
revoke all on public.rips_card_loads from anon, authenticated;

-- total the customer pays so that total − (bp% of total + fixed) >= amount
create or replace function public.rips_card_total(p_amount bigint, p_bp int, p_fixed int) returns bigint language sql immutable as
$$ select ceil((p_amount + greatest(0, p_fixed)) * 10000.0 / (10000 - least(2000, greatest(0, p_bp))))::bigint $$;

-- customer: is card pay available, what does it cost, and which payments are still unconfirmed
create or replace function public.rips_card_info(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); s public.rips_settings; v_test boolean; v_p jsonb;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into s from public.rips_settings where id = 1;
  select is_test into v_test from public.rips_customers where id = v_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount_cents', amount_cents, 'total_cents', total_cents) order by id desc), '[]'::jsonb) into v_p
    from public.rips_card_loads where customer_id = v_id and status = 'pending' and square_order_id is not null and created_at > now() - interval '48 hours';
  return jsonb_build_object('ok', true, 'on', s.card_on and not v_test, 'fee_bp', s.card_fee_bp, 'fee_fixed', s.card_fee_fixed,
                            'min_cents', s.card_min_cents, 'max_cents', s.card_max_cents, 'pending', v_p);
end $$;

-- Edge Function only: start a card load
create or replace function public.rips_card_load_begin(p_token text, p_amount bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); s public.rips_settings; c public.rips_customers; v_total bigint; v_load bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into s from public.rips_settings where id = 1;
  select * into c from public.rips_customers where id = v_id;
  if c.is_test then return jsonb_build_object('ok', false, 'error', 'Test accounts cannot pay by card. Use test money.'); end if;
  if not s.card_on or not s.public_open then return jsonb_build_object('ok', false, 'error', 'Card payments are not available right now.'); end if;
  if p_amount is null or p_amount < s.card_min_cents or p_amount > s.card_max_cents then
    return jsonb_build_object('ok', false, 'error', 'Enter an amount from $' || to_char(s.card_min_cents / 100.0, 'FM999990.00') || ' to $' || to_char(s.card_max_cents / 100.0, 'FM999990.00') || '.'); end if;
  if (select count(*) from public.rips_card_loads where customer_id = v_id and created_at > now() - interval '1 hour') >= 8 then
    return jsonb_build_object('ok', false, 'error', 'Too many card attempts. Try again in an hour.'); end if;
  v_total := public.rips_card_total(p_amount, s.card_fee_bp, s.card_fee_fixed);
  insert into public.rips_card_loads (customer_id, amount_cents, fee_cents, total_cents) values (v_id, p_amount, v_total - p_amount, v_total) returning id into v_load;
  return jsonb_build_object('ok', true, 'id', v_load, 'amount_cents', p_amount, 'fee_cents', v_total - p_amount, 'total_cents', v_total);
end $$;

-- Edge Function only: remember the Square order behind a load
create or replace function public.rips_card_load_link(p_id bigint, p_order text, p_link text) returns void language sql security definer set search_path = public as
$$ update public.rips_card_loads set square_order_id = p_order, square_link_id = p_link where id = p_id and status = 'pending' $$;

-- Edge Function only: read a load that belongs to this customer
create or replace function public.rips_card_load_get(p_token text, p_id bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); l public.rips_card_loads;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into l from public.rips_card_loads where id = p_id and customer_id = v_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'Payment not found.'); end if;
  return jsonb_build_object('ok', true, 'id', l.id, 'status', l.status, 'amount_cents', l.amount_cents, 'total_cents', l.total_cents, 'order_id', l.square_order_id,
                            'credits_cents', (select credits_cents from public.rips_customers where id = v_id));
end $$;

-- Edge Function only: Square confirmed the money. Credits exactly once.
create or replace function public.rips_card_load_paid(p_id bigint, p_payment text, p_paid bigint, p_fee bigint) returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.rips_card_loads; v_bal bigint;
begin
  select * into l from public.rips_card_loads where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Payment not found.'); end if;
  if l.status = 'paid' then
    return jsonb_build_object('ok', true, 'already', true, 'status', 'paid', 'amount_cents', l.amount_cents, 'credits_cents', (select credits_cents from public.rips_customers where id = l.customer_id)); end if;
  if coalesce(p_paid, 0) < l.total_cents then return jsonb_build_object('ok', false, 'error', 'Square shows less than the amount due.'); end if;
  if exists (select 1 from public.rips_card_loads where square_payment_id = p_payment and id <> l.id) then return jsonb_build_object('ok', false, 'error', 'That payment was already used.'); end if;
  update public.rips_card_loads set status = 'paid', paid_at = now(), square_payment_id = p_payment, actual_fee_cents = p_fee where id = l.id;
  perform 1 from public.rips_customers where id = l.customer_id for update;
  v_bal := public.rips_move(l.customer_id, l.amount_cents, 'load', 'Added funds by card', 'square-online', 'square');
  perform public.rips_show_post(1, l.amount_cents, 'square', 'online');
  return jsonb_build_object('ok', true, 'status', 'paid', 'amount_cents', l.amount_cents, 'credits_cents', v_bal);
end $$;

-- staff: switch card pay on/off, set the fee to match the Square rate, see totals
create or replace function public.rips_staff_card(p_user text, p_pass text, p_on boolean default null, p_fee_bp int default null, p_fee_fixed int default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.rips_settings;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_fee_bp is not null and (p_fee_bp < 0 or p_fee_bp > 1000) then return jsonb_build_object('ok', false, 'error', 'The percentage fee must be between 0 and 10.'); end if;
  if p_fee_fixed is not null and (p_fee_fixed < 0 or p_fee_fixed > 200) then return jsonb_build_object('ok', false, 'error', 'The fixed fee must be between $0 and $2.'); end if;
  update public.rips_settings set card_on = coalesce(p_on, card_on), card_fee_bp = coalesce(p_fee_bp, card_fee_bp), card_fee_fixed = coalesce(p_fee_fixed, card_fee_fixed) where id = 1 returning * into s;
  return jsonb_build_object('ok', true, 'on', s.card_on, 'fee_bp', s.card_fee_bp, 'fee_fixed', s.card_fee_fixed,
    'paid_count', (select count(*) from public.rips_card_loads where status = 'paid'),
    'credits_cents', (select coalesce(sum(amount_cents),0) from public.rips_card_loads where status = 'paid'),
    'fees_charged_cents', (select coalesce(sum(fee_cents),0) from public.rips_card_loads where status = 'paid'),
    'fees_square_cents', (select coalesce(sum(actual_fee_cents),0) from public.rips_card_loads where status = 'paid'),
    'unconfirmed', (select count(*) from public.rips_card_loads where status = 'pending' and square_order_id is not null and created_at > now() - interval '48 hours'));
end $$;

do $$ declare f text; begin
  foreach f in array array['rips_card_total(bigint,int,int)','rips_card_info(text)','rips_card_load_begin(text,bigint)','rips_card_load_link(bigint,text,text)',
                           'rips_card_load_get(text,bigint)','rips_card_load_paid(bigint,text,bigint,bigint)','rips_staff_card(text,text,boolean,int,int)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
end $$;
grant execute on function public.rips_card_info(text) to anon, authenticated;
grant execute on function public.rips_staff_card(text, text, boolean, int, int) to anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.rips_card_load_begin(text, bigint), public.rips_card_load_link(bigint, text, text),
                              public.rips_card_load_get(text, bigint), public.rips_card_load_paid(bigint, text, bigint, bigint) to service_role;
  end if;
end $$;
