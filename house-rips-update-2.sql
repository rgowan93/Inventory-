-- House Rips v2
--  • kept cards are stored in the customer's cards; they can sell back or redeem later
--  • staff hand-over queue only lists cards the customer asked to redeem
--  • pack art style (chest colours / graded slab)
--  • customers no longer receive buyback amounts before they buy
--  • customer feature requests, shown to staff
--  • staff can apply new card quantities for a pack in one step (tier percentage tool)

alter table public.rips_games add column if not exists art_style text not null default 'chest-gold';
alter table public.rips_pulls add column if not exists redeem_at timestamptz;

create table if not exists public.rips_feedback (
  id bigserial primary key,
  customer_id bigint not null references public.rips_customers(id),
  body text not null,
  status text not null default 'new',
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  done_by text, done_at timestamptz
);
alter table public.rips_feedback enable row level security;
revoke all on public.rips_feedback from anon, authenticated;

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
         'since', v_since, 'opened', v_opened, 'seed_hash', g.seed_hash);
  if p_staff then
    v := v || jsonb_build_object('house_pct', g.house_pct, 'rate_pcm', g.rate_pcm, 'sales_cents', g.sales_cents, 'payout_cents', g.payout_cents,
           'surplus_cents', public.rips_surplus(g), 'nonce', g.nonce);
  end if;
  return v;
end $$;

create or replace function public.rips_pull_json(p public.rips_pulls) returns jsonb language sql stable as
$$ select jsonb_build_object('id', p.id, 'game_id', p.game_id, 'card_id', p.card_id, 'name', p.card_name, 'photo_url', p.photo_url, 'tier', p.tier,
     'price_cents', p.price_cents, 'value_cents', p.value_cents, 'buyback_cents', p.buyback_cents, 'decision', p.decision,
     'delivered', p.delivered_at is not null, 'redeem', p.redeem_at is not null, 'is_test', p.is_test, 'nonce', p.nonce, 'client_seed', p.client_seed,
     'roll_hex', p.roll_hex, 'grail_ppb', p.grail_ppb, 'seed_hash', p.seed_hash, 'created_at', p.created_at) $$;

-- keep = store the card on the account. A stored card can still be sold back later,
-- until the customer asks to redeem it or staff hands it over.
create or replace function public.rips_decide(p_token text, p_pull bigint, p_choice text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); p public.rips_pulls; v_bal bigint;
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
      update public.rips_cards set qty = qty + 1 where id = p.card_id;      -- back into this pack's inventory
    end if;
    if p.buyback_cents > 0 then v_bal := public.rips_move(v_id, p.buyback_cents, 'buyback', p.card_name, null, null); end if;
    return jsonb_build_object('ok', true, 'decision', 'sold', 'credits_cents', v_bal);
  end if;
  update public.rips_pulls set decision = 'kept', decided_at = now() where id = p.id;
  return jsonb_build_object('ok', true, 'decision', 'kept', 'credits_cents', v_bal);
end $$;

-- ask staff to hand a stored card over (or take the request back)
create or replace function public.rips_redeem(p_token text, p_pull bigint, p_on boolean) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token);
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_pulls set redeem_at = case when coalesce(p_on, true) then coalesce(redeem_at, now()) else null end
    where id = p_pull and customer_id = v_id and decision = 'kept' and delivered_at is null;
  if not found then return jsonb_build_object('ok', false, 'error', 'That card is not in your cards.'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_feature_request(p_token text, p_body text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v_body text := trim(coalesce(p_body,'')); v_test boolean;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v_body) < 5 then return jsonb_build_object('ok', false, 'error', 'Tell us a little more.'); end if;
  if length(v_body) > 1000 then return jsonb_build_object('ok', false, 'error', 'Please keep it under 1,000 characters.'); end if;
  if (select count(*) from public.rips_feedback where customer_id = v_id and created_at > now() - interval '1 day') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'Thanks! You have sent several today. Try again tomorrow.'); end if;
  select is_test into v_test from public.rips_customers where id = v_id;
  insert into public.rips_feedback (customer_id, body, is_test) values (v_id, v_body, v_test);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_staff_feature_done(p_user text, p_pass text, p_id bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_feedback set status = 'done', done_by = lower(trim(p_user)), done_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.rips_staff_state(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_games jsonb; v_cats jsonb; v_reqs jsonb; v_hand jsonb; v_set jsonb; v_tot jsonb; v_feat jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(public.rips_game_json(g, true) order by g.id desc), '[]'::jsonb) into v_games from public.rips_games g where not g.deleted;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'sort', sort) order by sort, id), '[]'::jsonb) into v_cats from public.rips_categories;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'amount_cents', r.amount_cents, 'fee_cents', r.fee_cents, 'is_test', r.is_test,
           'created_at', r.created_at, 'customer', c.name, 'phone', c.phone, 'credits_cents', c.credits_cents) order by r.id), '[]'::jsonb) into v_reqs
    from public.rips_requests r join public.rips_customers c on c.id = r.customer_id where r.status = 'pending';
  select coalesce(jsonb_agg(public.rips_pull_json(p) || jsonb_build_object('customer', c.name, 'phone', c.phone, 'game', g.name) order by p.redeem_at, p.id), '[]'::jsonb) into v_hand
    from public.rips_pulls p join public.rips_customers c on c.id = p.customer_id join public.rips_games g on g.id = p.game_id
    where p.decision = 'kept' and p.delivered_at is null and p.redeem_at is not null;
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'is_test', f.is_test, 'created_at', f.created_at, 'customer', c.name, 'phone', c.phone) order by f.id), '[]'::jsonb) into v_feat
    from public.rips_feedback f join public.rips_customers c on c.id = f.customer_id where f.status = 'new';
  select jsonb_build_object('public_open', public_open, 'split', split) into v_set from public.rips_settings where id = 1;
  select jsonb_build_object(
      'credits_owed_cents', (select coalesce(sum(credits_cents),0) from public.rips_customers where not is_test),
      'customers', (select count(*) from public.rips_customers where not is_test),
      'loaded_cents', (select coalesce(sum(delta_cents),0) from public.rips_ledger where kind = 'load' and not is_test),
      'cashed_out_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'cashout' and not is_test),
      'fees_cents', (select coalesce(-sum(delta_cents),0) from public.rips_ledger where kind = 'fee' and not is_test),
      'stored_cards', (select count(*) from public.rips_pulls where decision = 'kept' and delivered_at is null and redeem_at is null and not is_test),
      'stored_value_cents', (select coalesce(sum(value_cents),0) from public.rips_pulls where decision = 'kept' and delivered_at is null and not is_test)
    ) into v_tot;
  return jsonb_build_object('ok', true, 'games', v_games, 'categories', v_cats, 'requests', v_reqs, 'handover', v_hand, 'features', v_feat, 'settings', v_set, 'totals', v_tot);
end $$;

create or replace function public.rips_staff_game_save(p_user text, p_pass text, p_game jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := nullif(p_game->>'id','')::bigint; v_name text := trim(coalesce(p_game->>'name','')); v_seed text; g public.rips_games;
  v_status text := coalesce(p_game->>'status','draft'); v_rev text[]; v_style text := p_game->>'art_style';
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v_name) < 2 or length(v_name) > 40 then return jsonb_build_object('ok', false, 'error', 'Enter a pack name.'); end if;
  if v_status not in ('draft','live','paused') then return jsonb_build_object('ok', false, 'error', 'Bad status.'); end if;
  if v_style is not null and v_style not in ('chest-gold','chest-red','chest-blue','chest-purple','chest-green','chest-dark','slab') then v_style := null; end if;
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
  perform public.rips_reprice(v_id);
  select * into g from public.rips_games where id = v_id;
  if v_status = 'live' then
    if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'Add at least one non-grail card before going live.', 'game', public.rips_game_json(g, true)); end if;
    if g.art_url = '' then return jsonb_build_object('ok', false, 'error', 'Add pack art before going live.', 'game', public.rips_game_json(g, true)); end if;
  end if;
  update public.rips_games set status = v_status where id = v_id returning * into g;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

-- apply new quantities for several cards of one pack at once, then re-price
create or replace function public.rips_staff_qty_apply(p_user text, p_pass text, p_game bigint, p_qty jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare g public.rips_games; k text; v int;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.rips_games where id = p_game and not deleted for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  if p_qty is null or jsonb_typeof(p_qty) <> 'object' then return jsonb_build_object('ok', false, 'error', 'Bad quantities.'); end if;
  for k in select jsonb_object_keys(p_qty) loop
    v := (p_qty->>k)::int;
    if v is null or v < 0 or v > 100000 then return jsonb_build_object('ok', false, 'error', 'Bad quantity.'); end if;
  end loop;
  for k in select jsonb_object_keys(p_qty) loop
    update public.rips_cards set qty = (p_qty->>k)::int where id = k::bigint and game_id = p_game and not deleted;
  end loop;
  perform public.rips_reprice(p_game);
  select * into g from public.rips_games where id = p_game;
  if g.price_cents <= 0 and g.status = 'live' then update public.rips_games set status = 'paused' where id = p_game returning * into g; end if;
  return jsonb_build_object('ok', true, 'game', public.rips_game_json(g, true));
end $$;

revoke all on function public.rips_redeem(text, bigint, boolean) from public;
revoke all on function public.rips_feature_request(text, text) from public;
revoke all on function public.rips_staff_feature_done(text, text, bigint) from public;
revoke all on function public.rips_staff_qty_apply(text, text, bigint, jsonb) from public;
grant execute on function public.rips_redeem(text, bigint, boolean) to anon, authenticated;
grant execute on function public.rips_feature_request(text, text) to anon, authenticated;
grant execute on function public.rips_staff_feature_done(text, text, bigint) to anon, authenticated;
grant execute on function public.rips_staff_qty_apply(text, text, bigint, jsonb) to anon, authenticated;
