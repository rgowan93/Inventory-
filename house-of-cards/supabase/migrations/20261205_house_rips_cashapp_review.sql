-- House Rips: Cash App add-funds requests, staff review log, customer overview, card deadlines.
--  • add-funds requests remember how the customer said they are paying (Cash App / at a show)
--  • denying a request needs a written reason; who accepted or denied is kept for review
--  • customers have an email; staff see every customer with balance and stored cards
--  • stored cards carry the date they were kept, for the 30-day + 7-day reminder

alter table public.rips_customers add column if not exists email text;
alter table public.rips_requests add column if not exists via text;
alter table public.rips_requests add column if not exists deny_reason text;
alter table public.rips_settings add column if not exists cashtag text not null default 'zorgsworld';

create or replace function public.rips_email_ok(p text) returns boolean language sql immutable as
$$ select p is not null and length(p) <= 120 and p ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' $$;

create or replace function public.rips_me_json(p_customer bigint) returns jsonb language sql stable security definer set search_path = public as
$$ select jsonb_build_object('id', id, 'name', name, 'phone', phone, 'email', email, 'credits_cents', credits_cents, 'is_test', is_test, 'created_at', created_at,
                             'ref_bank_cents', ref_bank_cents, 'ref_code', ref_code)
     from public.rips_customers where id = p_customer $$;

create or replace function public.rips_pull_json(p public.rips_pulls) returns jsonb language sql stable as
$$ select jsonb_build_object('id', p.id, 'game_id', p.game_id, 'card_id', p.card_id, 'name', p.card_name, 'photo_url', p.photo_url, 'tier', p.tier,
     'price_cents', p.price_cents, 'value_cents', p.value_cents, 'buyback_cents', p.buyback_cents, 'decision', p.decision, 'decided_at', p.decided_at,
     'delivered', p.delivered_at is not null, 'redeem', p.redeem_at is not null, 'is_test', p.is_test, 'nonce', p.nonce, 'client_seed', p.client_seed,
     'roll_hex', p.roll_hex, 'grail_ppb', p.grail_ppb, 'seed_hash', p.seed_hash, 'created_at', p.created_at) $$;

drop function if exists public.rips_signup(text, text, text, text);
create or replace function public.rips_signup(p_phone text, p_name text, p_pin text, p_ref text default null, p_email text default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); v_name text := trim(coalesce(p_name,'')); v_id bigint;
  v_code text := upper(regexp_replace(coalesce(p_ref,''), '[^A-Za-z0-9]', '', 'g')); v_by bigint; v_email text := nullif(lower(trim(coalesce(p_email,''))), '');
begin
  if not (select public_open from public.rips_settings where id = 1) then return jsonb_build_object('ok', false, 'error', 'House Rips is not open yet.'); end if;
  if length(v_phone) = 11 and left(v_phone,1) = '1' then v_phone := substr(v_phone, 2); end if;
  if length(v_phone) <> 10 then return jsonb_build_object('ok', false, 'error', 'Enter a 10-digit phone number.'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter your name.'); end if;
  if v_email is not null and not public.rips_email_ok(v_email) then return jsonb_build_object('ok', false, 'error', 'Enter a valid email address.'); end if;
  if coalesce(p_pin,'') !~ '^\d{4,8}$' then return jsonb_build_object('ok', false, 'error', 'PIN must be 4 to 8 digits.'); end if;
  if exists (select 1 from public.rips_customers where phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'That phone number already has an account. Sign in instead.'); end if;
  if v_code <> '' then
    select id into v_by from public.rips_customers where ref_code = v_code and not is_test;
    if v_by is null then return jsonb_build_object('ok', false, 'error', 'That referral code was not found. Check it, or clear it to sign up without one.'); end if;
  end if;
  insert into public.rips_customers (phone, name, email, pin_hash, referred_by) values (v_phone, v_name, v_email, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), v_by) returning id into v_id;
  perform public.rips_ref_code_for(v_id);
  return jsonb_build_object('ok', true, 'token', public.rips_new_session(v_id), 'me', public.rips_me_json(v_id), 'referred', v_by is not null);
end $$;

create or replace function public.rips_set_email(p_token text, p_email text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v_email text := lower(trim(coalesce(p_email,'')));
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if not public.rips_email_ok(v_email) then return jsonb_build_object('ok', false, 'error', 'Enter a valid email address.'); end if;
  update public.rips_customers set email = v_email where id = v_id;
  return jsonb_build_object('ok', true, 'me', public.rips_me_json(v_id));
end $$;

-- customer: ask to add funds (p_via: 'cashapp' or 'show') or to cash out
drop function if exists public.rips_request(text, text, bigint);
create or replace function public.rips_request(p_token text, p_kind text, p_amount bigint, p_via text default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_req bigint; v_fee bigint := 0; v_via text := case when p_via in ('cashapp','show') then p_via else null end;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if p_kind not in ('add','cashout') then return jsonb_build_object('ok', false, 'error', 'Bad request.'); end if;
  select * into c from public.rips_customers where id = v_id for update;
  if exists (select 1 from public.rips_requests where customer_id = v_id and status = 'pending') then
    return jsonb_build_object('ok', false, 'error', 'You already have a request waiting for staff.'); end if;
  if p_kind = 'add' then
    if p_amount is null or p_amount < 100 or p_amount > 500000 then return jsonb_build_object('ok', false, 'error', 'Enter an amount from $1 to $5,000.'); end if;
  else
    v_via := 'show';
    if p_amount is null or p_amount < 200 then return jsonb_build_object('ok', false, 'error', 'The smallest cash out is $2.00.'); end if;
    if p_amount > c.credits_cents then return jsonb_build_object('ok', false, 'error', 'You do not have that many credits.'); end if;
    if exists (select 1 from public.rips_pulls where customer_id = v_id and decision = 'pending') then
      return jsonb_build_object('ok', false, 'error', 'Choose keep or sell on your open pulls first.'); end if;
    v_fee := public.rips_fee(p_amount);
  end if;
  insert into public.rips_requests (customer_id, kind, amount_cents, fee_cents, is_test, via) values (v_id, p_kind, p_amount, v_fee, c.is_test, v_via) returning id into v_req;
  return jsonb_build_object('ok', true, 'id', v_req, 'fee_cents', v_fee, 'via', v_via);
end $$;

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
           'method', method, 'via', via, 'deny_reason', deny_reason, 'created_at', created_at) order by id desc), '[]'::jsonb) into v_reqs
    from (select * from public.rips_requests where customer_id = v_id order by id desc limit 10) r;
  return jsonb_build_object('ok', true, 'me', public.rips_me_json(v_id), 'categories', v_cats, 'games', v_games, 'pulls', v_pulls, 'requests', v_reqs,
                            'cashtag', (select cashtag from public.rips_settings where id = 1), 'now', now());
end $$;

-- staff: accept or deny. Denying needs a written reason. Who did it is always recorded.
drop function if exists public.rips_staff_request_resolve(text, text, bigint, boolean, text);
create or replace function public.rips_staff_request_resolve(p_user text, p_pass text, p_req bigint, p_accept boolean, p_method text, p_reason text default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.rips_requests; c public.rips_customers; v_u text := lower(trim(p_user)); v_bal bigint; v_reason text := trim(coalesce(p_reason,''));
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into r from public.rips_requests where id = p_req for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Request not found.'); end if;
  if r.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'Already handled by ' || coalesce(r.staff, 'someone else') || '.'); end if;
  if not coalesce(p_accept, false) then
    if length(v_reason) < 3 then return jsonb_build_object('ok', false, 'error', 'Write why you are denying it.'); end if;
    update public.rips_requests set status = 'denied', staff = v_u, resolved_at = now(), deny_reason = left(v_reason, 300) where id = r.id;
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

-- staff: who accepted / denied what, newest first
create or replace function public.rips_staff_request_log(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(x order by (x->>'id')::bigint desc), '[]'::jsonb) into v from (
    select jsonb_build_object('id', r.id, 'kind', r.kind, 'amount_cents', r.amount_cents, 'fee_cents', r.fee_cents, 'status', r.status, 'method', r.method, 'via', r.via,
             'staff', r.staff, 'deny_reason', r.deny_reason, 'created_at', r.created_at, 'resolved_at', r.resolved_at, 'is_test', r.is_test, 'customer', c.name, 'phone', c.phone) as x
      from public.rips_requests r join public.rips_customers c on c.id = r.customer_id where r.status <> 'pending' order by r.id desc limit 300) q;
  return jsonb_build_object('ok', true, 'log', v);
end $$;

create or replace function public.rips_staff_state(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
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
  select jsonb_build_object('public_open', public_open, 'split', split, 'cashtag', cashtag) into v_set from public.rips_settings where id = 1;
  select jsonb_build_object(
      'credits_owed_cents', (select coalesce(sum(credits_cents),0) from public.rips_customers where not is_test),
      'customers', (select count(*) from public.rips_customers where not is_test),
      'loaded_cents', (select coalesce(sum(delta_cents),0) from public.rips_ledger where kind = 'load' and not is_test),
      'cashed_out_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'cashout' and not is_test),
      'fees_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'fee' and not is_test),
      'stored_cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and redeem_at is null and not is_test),
      'stored_value_cents', (select coalesce(sum(value_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test),
      'overdue_cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and redeem_at is null and not is_test and decided_at < now() - interval '37 days')
    ) into v_tot;
  return jsonb_build_object('ok', true, 'games', v_games, 'categories', v_cats, 'requests', v_reqs, 'handover', v_hand, 'features', v_feat, 'settings', v_set, 'totals', v_tot);
end $$;

-- staff: every customer with balance and stored cards, plus the grand totals
create or replace function public.rips_staff_customers(p_user text, p_pass text, p_q text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_q text := lower(trim(coalesce(p_q,''))); v_d text := regexp_replace(lower(trim(coalesce(p_q,''))), '\D', '', 'g'); v jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'email', c.email, 'credits_cents', c.credits_cents, 'is_test', c.is_test,
           'locked', c.locked_until is not null and c.locked_until > now(), 'created_at', c.created_at,
           'cards', k.n, 'cards_value_cents', k.v, 'overdue', k.o) order by c.name), '[]'::jsonb) into v
    from (select * from public.rips_customers where not is_test and (v_q = '' or lower(name) like '%' || v_q || '%' or lower(coalesce(email,'')) like '%' || v_q || '%' or (v_d <> '' and phone like '%' || v_d || '%'))
          order by name limit 300) c
    left join lateral (select count(*) as n, coalesce(sum(value_cents),0) as v, count(*) filter (where redeem_at is null and decided_at < now() - interval '37 days') as o
                         from public.rips_pulls p where p.customer_id = c.id and p.decision = 'kept' and p.delivered_at is null) k on true;
  return jsonb_build_object('ok', true, 'customers', v, 'totals', jsonb_build_object(
    'customers', (select count(*) from public.rips_customers where not is_test),
    'credits_cents', (select coalesce(sum(credits_cents),0) from public.rips_customers where not is_test),
    'cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test),
    'cards_value_cents', (select coalesce(sum(value_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test),
    'cards_buyback_cents', (select coalesce(sum(buyback_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test)));
end $$;

create or replace function public.rips_staff_customer_cards(p_user text, p_pass text, p_customer bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(public.rips_pull_json(p) || jsonb_build_object('game', g.name) order by p.value_cents desc, p.id), '[]'::jsonb) into v
    from public.rips_pulls p join public.rips_games g on g.id = p.game_id where p.customer_id = p_customer and p.decision = 'kept' and p.delivered_at is null;
  return jsonb_build_object('ok', true, 'cards', v, 'me', public.rips_me_json(p_customer));
end $$;

create or replace function public.rips_staff_cashtag(p_user text, p_pass text, p_tag text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text := regexp_replace(coalesce(p_tag,''), '[^A-Za-z0-9_]', '', 'g');
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v) < 1 or length(v) > 20 then return jsonb_build_object('ok', false, 'error', 'Enter your $cashtag.'); end if;
  update public.rips_settings set cashtag = v where id = 1;
  return jsonb_build_object('ok', true, 'cashtag', v);
end $$;

-- Edge Function only (rips-notify): what to tell staff about a brand-new request
create or replace function public.rips_notify_info(p_token text, p_req bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); r public.rips_requests; c public.rips_customers;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into r from public.rips_requests where id = p_req and customer_id = v_id and status = 'pending' and created_at > now() - interval '10 minutes';
  if not found then return jsonb_build_object('ok', false, 'error', 'No new request.'); end if;
  select * into c from public.rips_customers where id = v_id;
  return jsonb_build_object('ok', true, 'kind', r.kind, 'amount_cents', r.amount_cents, 'via', r.via, 'name', c.name, 'is_test', r.is_test);
end $$;

do $$ declare f text; begin
  foreach f in array array['rips_email_ok(text)','rips_me_json(bigint)','rips_pull_json(public.rips_pulls)','rips_signup(text,text,text,text,text)','rips_set_email(text,text)',
    'rips_request(text,text,bigint,text)','rips_staff_request_resolve(text,text,bigint,boolean,text,text)','rips_staff_request_log(text,text)',
    'rips_staff_customer_cards(text,text,bigint)','rips_staff_cashtag(text,text,text)','rips_notify_info(text,bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['rips_signup(text,text,text,text,text)','rips_set_email(text,text)','rips_request(text,text,bigint,text)',
    'rips_staff_request_resolve(text,text,bigint,boolean,text,text)','rips_staff_request_log(text,text)','rips_staff_customer_cards(text,text,bigint)','rips_staff_cashtag(text,text,text)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.rips_notify_info(text, bigint) to service_role; end if;
end $$;
