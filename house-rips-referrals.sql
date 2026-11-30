-- House Rips referrals
--  • every customer has a short referral code / link
--  • a new customer can sign up with a code; the referrer then earns, into a separate
--    "referral bank": 1% of every dollar that person adds to their credits, and a one-time
--    $5.00 once that person has added $25.00 AND opened $25.00 of packs
--  • at $2.00 or more the referral bank can be moved into credits
-- Test accounts never earn or generate referral money.

alter table public.rips_customers add column if not exists ref_code text;
alter table public.rips_customers add column if not exists referred_by bigint references public.rips_customers(id);
alter table public.rips_customers add column if not exists ref_bank_cents bigint not null default 0 check (ref_bank_cents >= 0);
alter table public.rips_customers add column if not exists ref_bonus_paid boolean not null default false;
create unique index if not exists rips_customers_ref_code on public.rips_customers(ref_code) where ref_code is not null;
create index if not exists rips_customers_referred_by on public.rips_customers(referred_by);

create table if not exists public.rips_ref_ledger (
  id bigserial primary key,
  referrer_id bigint not null references public.rips_customers(id),
  from_customer bigint references public.rips_customers(id),
  cents bigint not null,
  kind text not null,                 -- percent | bonus | transfer
  created_at timestamptz not null default now()
);
create index if not exists rips_ref_ledger_ref on public.rips_ref_ledger(referrer_id, id desc);
alter table public.rips_ref_ledger enable row level security;
revoke all on public.rips_ref_ledger from anon, authenticated;

create or replace function public.rips_ref_code_for(p_customer bigint) returns text language plpgsql security definer set search_path = public, extensions as $$
declare v text; v_abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea;
begin
  select ref_code into v from public.rips_customers where id = p_customer;
  if v is not null then return v; end if;
  loop
    b := extensions.gen_random_bytes(6); v := '';
    for i in 0..5 loop v := v || substr(v_abc, 1 + (get_byte(b, i) % length(v_abc)), 1); end loop;
    begin
      update public.rips_customers set ref_code = v where id = p_customer and ref_code is null;
      exit;
    exception when unique_violation then null; end;
  end loop;
  select ref_code into v from public.rips_customers where id = p_customer;
  return v;
end $$;

-- called from rips_move after a real load or pack purchase by p_customer
create or replace function public.rips_ref_eval(p_customer bigint, p_loaded bigint) returns void language plpgsql security definer set search_path = public as $$
declare c public.rips_customers; v_pct bigint; v_loaded bigint; v_spent bigint;
begin
  select * into c from public.rips_customers where id = p_customer;
  if c.referred_by is null or c.is_test then return; end if;
  if coalesce(p_loaded, 0) > 0 then
    v_pct := floor(p_loaded / 100.0)::bigint;                       -- 1%, rounded down to the cent
    if v_pct > 0 then
      update public.rips_customers set ref_bank_cents = ref_bank_cents + v_pct where id = c.referred_by;
      insert into public.rips_ref_ledger (referrer_id, from_customer, cents, kind) values (c.referred_by, c.id, v_pct, 'percent');
    end if;
  end if;
  if not c.ref_bonus_paid then
    select coalesce(sum(delta_cents) filter (where kind = 'load'), 0), coalesce(-sum(delta_cents) filter (where kind = 'buy'), 0)
      into v_loaded, v_spent from public.rips_ledger where customer_id = c.id;
    if v_loaded >= 2500 and v_spent >= 2500 then
      update public.rips_customers set ref_bonus_paid = true where id = c.id and not ref_bonus_paid;
      if found then
        update public.rips_customers set ref_bank_cents = ref_bank_cents + 500 where id = c.referred_by;
        insert into public.rips_ref_ledger (referrer_id, from_customer, cents, kind) values (c.referred_by, c.id, 500, 'bonus');
      end if;
    end if;
  end if;
end $$;

-- credit movement: the ONLY place a balance changes (now also feeds referrals)
create or replace function public.rips_move(p_customer bigint, p_delta bigint, p_kind text, p_ref text, p_staff text, p_method text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_bal bigint; v_test boolean;
begin
  update public.rips_customers set credits_cents = credits_cents + p_delta where id = p_customer returning credits_cents, is_test into v_bal, v_test;
  insert into public.rips_ledger (customer_id, delta_cents, balance_after, kind, ref, staff, method, is_test)
    values (p_customer, p_delta, v_bal, p_kind, p_ref, p_staff, p_method, v_test);
  if not v_test and p_kind in ('load', 'buy') then
    perform public.rips_ref_eval(p_customer, case when p_kind = 'load' then p_delta else 0 end);
  end if;
  return v_bal;
end $$;

create or replace function public.rips_me_json(p_customer bigint) returns jsonb language sql stable security definer set search_path = public as
$$ select jsonb_build_object('id', id, 'name', name, 'phone', phone, 'credits_cents', credits_cents, 'is_test', is_test, 'created_at', created_at,
                             'ref_bank_cents', ref_bank_cents, 'ref_code', ref_code)
     from public.rips_customers where id = p_customer $$;

drop function if exists public.rips_signup(text, text, text);
create or replace function public.rips_signup(p_phone text, p_name text, p_pin text, p_ref text default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); v_name text := trim(coalesce(p_name,'')); v_id bigint;
  v_code text := upper(regexp_replace(coalesce(p_ref,''), '[^A-Za-z0-9]', '', 'g')); v_by bigint;
begin
  if not (select public_open from public.rips_settings where id = 1) then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
  if length(v_phone) = 11 and left(v_phone,1) = '1' then v_phone := substr(v_phone, 2); end if;
  if length(v_phone) <> 10 then return jsonb_build_object('ok', false, 'error', 'Enter a 10-digit phone number.'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter your name.'); end if;
  if coalesce(p_pin,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  if exists (select 1 from public.rips_customers where phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'That phone number already has an account. Sign in instead.'); end if;
  if v_code <> '' then
    select id into v_by from public.rips_customers where ref_code = v_code and not is_test;
    if v_by is null then return jsonb_build_object('ok', false, 'error', 'That referral code was not found. Check it, or clear it to sign up without one.'); end if;
  end if;
  insert into public.rips_customers (phone, name, pin_hash, referred_by) values (v_phone, v_name, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), v_by) returning id into v_id;
  perform public.rips_ref_code_for(v_id);
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(v_id), 'me', public.rips_me_json(v_id), 'referred', v_by is not null);
end $$;

create or replace function public.rips_ref_info(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_list jsonb;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform public.rips_ref_code_for(v_id);
  select * into c from public.rips_customers where id = v_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', split_part(r.name, ' ', 1) || case when position(' ' in r.name) > 0 then ' ' || left(split_part(r.name, ' ', 2), 1) || '.' else '' end,
           'joined', r.created_at, 'bonus_paid', r.ref_bonus_paid,
           'earned_cents', (select coalesce(sum(cents),0) from public.rips_ref_ledger l where l.referrer_id = v_id and l.from_customer = r.id)) order by r.id desc), '[]'::jsonb)
    into v_list from public.rips_customers r where r.referred_by = v_id;
  return jsonb_build_object('ok', true, 'code', c.ref_code, 'bank_cents', c.ref_bank_cents, 'min_transfer_cents', 200, 'referred', v_list,
    'earned_cents', (select coalesce(sum(cents),0) from public.rips_ref_ledger where referrer_id = v_id and kind in ('percent','bonus')),
    'is_test', c.is_test);
end $$;

create or replace function public.rips_ref_transfer(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_bal bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if c.ref_bank_cents < 200 then return jsonb_build_object('ok', false, 'error', 'You need at least $2.00 in referral bucks to transfer.'); end if;
  update public.rips_customers set ref_bank_cents = 0 where id = v_id;
  insert into public.rips_ref_ledger (referrer_id, cents, kind) values (v_id, -c.ref_bank_cents, 'transfer');
  v_bal := public.rips_move(v_id, c.ref_bank_cents, 'referral', 'Referral bucks', null, null);
  return jsonb_build_object('ok', true, 'moved_cents', c.ref_bank_cents, 'credits_cents', v_bal);
end $$;

-- staff totals: what is owed in referral bucks
create or replace function public.rips_staff_ref_totals(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  return jsonb_build_object('ok', true,
    'bank_owed_cents', (select coalesce(sum(ref_bank_cents),0) from public.rips_customers where not is_test),
    'earned_cents', (select coalesce(sum(cents),0) from public.rips_ref_ledger where kind in ('percent','bonus')),
    'referred', (select count(*) from public.rips_customers where referred_by is not null and not is_test),
    'bonuses', (select count(*) from public.rips_ref_ledger where kind = 'bonus'));
end $$;

revoke all on function public.rips_ref_code_for(bigint) from public, anon, authenticated;
revoke all on function public.rips_ref_eval(bigint, bigint) from public, anon, authenticated;
revoke all on function public.rips_move(bigint, bigint, text, text, text, text) from public, anon, authenticated;
revoke all on function public.rips_me_json(bigint) from public, anon, authenticated;
revoke all on function public.rips_signup(text, text, text, text) from public;
revoke all on function public.rips_ref_info(text) from public;
revoke all on function public.rips_ref_transfer(text) from public;
revoke all on function public.rips_staff_ref_totals(text, text) from public;
grant execute on function public.rips_signup(text, text, text, text) to anon, authenticated;
grant execute on function public.rips_ref_info(text) to anon, authenticated;
grant execute on function public.rips_ref_transfer(text) to anon, authenticated;
grant execute on function public.rips_staff_ref_totals(text, text) to anon, authenticated;
