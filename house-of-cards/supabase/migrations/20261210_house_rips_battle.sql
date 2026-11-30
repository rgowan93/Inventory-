-- House Rips: BATTLE ARENA. 2 to 10 players each pay the buy-in and pull one card from a battle pack
-- at the same moment. Highest value takes every card. Ties: 3+ draw straws (shortest is out) until two
-- remain, then rock-paper-scissors, first to 3. Anyone who disappears for 15 seconds in a tie-break forfeits.
-- Each pull is a normal engine pull (same odds, same stock, same sales/payout sums), so the house margin is unchanged.
-- Safe to run more than once.
alter table public.rips_games add column if not exists battle boolean not null default false;
alter table public.rips_pulls add column if not exists battle_id bigint;
alter table public.rips_pulls add column if not exists puller_id bigint;

create table if not exists public.rips_battles (
  id bigint generated always as identity primary key,
  game_id bigint not null references public.rips_games(id),
  size int not null check (size between 2 and 10),
  klass text not null default 'real',              -- real / beta / test lobbies never mix
  price_cents int not null,
  status text not null default 'open',             -- open, ready, reveal, tiebreak, done, cancelled
  ready_deadline timestamptz, reveal_until timestamptz,
  tb_kind text, tb_round int not null default 0, tb_started timestamptz, tb_deadline timestamptz, tb_show_until timestamptz, tb_result jsonb,
  winner_seat int, note text,
  created_at timestamptz not null default now(), started_at timestamptz, done_at timestamptz
);
create table if not exists public.rips_battle_players (
  battle_id bigint not null references public.rips_battles(id) on delete cascade,
  seat int not null,
  customer_id bigint not null references public.rips_customers(id),
  is_bot boolean not null default false,
  ready boolean not null default false,
  pull_id bigint, value_cents int,
  alive boolean not null default true, out_reason text,
  pick text, score int not null default 0,
  joined_at timestamptz not null default now(), last_seen timestamptz not null default now(),
  primary key (battle_id, seat)
);
create index if not exists rips_battle_players_cust on public.rips_battle_players (customer_id);
create index if not exists rips_battles_open on public.rips_battles (status) where status in ('open','ready','reveal','tiebreak');
alter table public.rips_battles enable row level security;
alter table public.rips_battle_players enable row level security;
revoke all on public.rips_battles, public.rips_battle_players from public, anon, authenticated;

create or replace function public.rips_klass(c public.rips_customers) returns text language sql immutable as $$
  select case when c.is_test then 'test' when c.is_beta then 'beta' else 'real' end $$;

-- "Reggie G." : enough to know who you are playing, without showing full names
create or replace function public.rips_short_name(p text) returns text language sql immutable as $$
  select case when array_length(a, 1) >= 2 then a[1] || ' ' || upper(left(a[array_length(a, 1)], 1)) || '.' else coalesce(a[1], 'Player') end
    from (select regexp_split_to_array(trim(coalesce(p, '')), '\s+') as a) q $$;

-- one engine pull for one battle seat (the same three-roll draw as rips_buy; the buy-in was charged when they joined)
create or replace function public.rips_battle_pull(p_customer bigint, p_game bigint, p_seed text, p_price int, p_battle bigint) returns public.rips_pulls
language plpgsql security definer set search_path = public, extensions as $$
declare c public.rips_customers; g public.rips_games; v_nonce bigint; v_hex text; v_r1 numeric; v_r2 numeric; v_r3 numeric; v_ppb int;
  wf numeric; wm numeric; wl numeric; wg numeric; sf numeric; sm numeric; sl numeric; sact numeric; v_d numeric;
  v_tier text; v_tw numeric; v_idx numeric; v_acc numeric; k public.rips_cards; v_pick public.rips_cards; p public.rips_pulls;
  v_two52 numeric := 4503599627370496; v_left int;
begin
  select * into c from public.rips_customers where id = p_customer;
  select * into g from public.rips_games where id = p_game for update;
  select coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'floor'), 0), coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'mid'), 0),
         coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'legendary'), 0), coalesce(sum(public.rips_w(value_cents)) filter (where tier = 'grand'), 0)
    into wf, wm, wl, wg
    from public.rips_cards where game_id = g.id and not deleted and qty > 0;
  sf := case when wf > 0 then greatest(0, g.share_floor) else 0 end;
  sm := case when wm > 0 then greatest(0, g.share_mid) else 0 end;
  sl := case when wl > 0 then greatest(0, g.share_leg) else 0 end;
  sact := sf + sm + sl;
  if sact <= 0 then return null; end if;
  if c.is_test and c.demo then v_d := least(sl * 9, sf); sl := sl + v_d; sf := sf - v_d; end if;
  if c.is_test then g.test_nonce := g.test_nonce + 1; v_nonce := g.test_nonce;
  else g.nonce := g.nonce + 1; v_nonce := g.nonce; end if;
  v_hex := encode(extensions.hmac((case when c.is_test then 'test:' else '' end) || p_seed || ':' || v_nonce, g.server_seed, 'sha256'), 'hex');
  v_r1 := public.rips_hex52(substr(v_hex, 1, 13)); v_r2 := public.rips_hex52(substr(v_hex, 14, 13)); v_r3 := public.rips_hex52(substr(v_hex, 27, 13));
  v_ppb := public.rips_grail_ppb(g);
  if c.is_test and c.demo then v_ppb := least(500000000, v_ppb * 10); end if;
  if wg > 0 and (v_r1 * 1000000000 < v_ppb::numeric * v_two52) then
    v_tier := 'grand'; v_tw := wg; v_idx := div(v_r2 * wg, v_two52);
  else
    v_idx := div(v_r2 * sact, v_two52);
    if sf > 0 and v_idx < sf then v_tier := 'floor'; v_tw := wf;
    elsif sm > 0 and v_idx < sf + sm then v_tier := 'mid'; v_tw := wm;
    else v_tier := case when sl > 0 then 'legendary' when sm > 0 then 'mid' else 'floor' end; v_tw := case when sl > 0 then wl when sm > 0 then wm else wf end; end if;
    v_idx := div(v_r3 * v_tw, v_two52);
  end if;
  v_acc := 0; v_pick := null;
  for k in select * from public.rips_cards where game_id = g.id and not deleted and qty > 0 and tier = v_tier order by id loop
    v_acc := v_acc + public.rips_w(k.value_cents); v_pick := k; exit when v_idx < v_acc;
  end loop;
  insert into public.rips_pulls (game_id, customer_id, puller_id, battle_id, card_id, card_name, photo_url, tier, price_cents, value_cents, buyback_cents, is_test, is_beta,
                                 nonce, client_seed, roll_hex, grail_ppb, seed_hash)
    values (g.id, p_customer, p_customer, p_battle, v_pick.id, v_pick.name, v_pick.photo_url, v_pick.tier, p_price, v_pick.value_cents,
            floor(v_pick.value_cents * v_pick.buyback_pct / 100.0)::int, c.is_test, c.is_beta, v_nonce, p_seed, v_hex, v_ppb, g.seed_hash)
    returning * into p;
  if c.is_test then update public.rips_games set test_nonce = g.test_nonce where id = g.id;
  else
    update public.rips_cards set qty = qty - 1 where id = v_pick.id returning qty into v_left;
    update public.rips_games set nonce = g.nonce, sales_cents = sales_cents + p_price, payout_cents = payout_cents + v_pick.value_cents where id = g.id;
    if v_left = 0 then perform public.rips_reprice_stock(g.id); end if;
  end if;
  return p;
end $$;

create or replace function public.rips_battle_refund(p_battle bigint, p_seat int, p_why text) returns void language plpgsql security definer set search_path = public, extensions as $$
declare pl public.rips_battle_players; b public.rips_battles;
begin
  select * into b from public.rips_battles where id = p_battle;
  delete from public.rips_battle_players where battle_id = p_battle and seat = p_seat returning * into pl;
  if found and not pl.is_bot then perform public.rips_move(pl.customer_id, b.price_cents, 'refund', p_why, null, null); end if;
end $$;

create or replace function public.rips_battle_finish(p_battle bigint, p_seat int) returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_cust bigint;
begin
  select customer_id into v_cust from public.rips_battle_players where battle_id = p_battle and seat = p_seat;
  update public.rips_pulls set customer_id = v_cust where battle_id = p_battle;                    -- WINNER TAKES ALL
  update public.rips_battle_players set alive = (seat = p_seat), out_reason = case when seat = p_seat then null else coalesce(out_reason, 'lost') end where battle_id = p_battle;
  update public.rips_battles set status = 'done', winner_seat = p_seat, done_at = now(), tb_deadline = null where id = p_battle;
end $$;

-- start the next tie-break round between the players still alive
create or replace function public.rips_battle_round(p_battle bigint) returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_n int;
begin
  select count(*) into v_n from public.rips_battle_players where battle_id = p_battle and alive;
  update public.rips_battle_players set pick = null where battle_id = p_battle;
  update public.rips_battles set status = 'tiebreak', tb_kind = case when v_n > 2 then 'straws' else 'rps' end,
         tb_round = case when tb_kind is distinct from (case when v_n > 2 then 'straws' else 'rps' end) then 1 else tb_round + 1 end,
         tb_started = now(), tb_deadline = now() + interval '20 seconds', tb_show_until = null, tb_result = null where id = p_battle;
end $$;

-- move a battle forward. Called on every poll from any player, and by the sweeper.
create or replace function public.rips_battle_tick(p_battle bigint) returns void language plpgsql security definer set search_path = public, extensions as $$
declare b public.rips_battles; pl public.rips_battle_players; p public.rips_pulls; v_n int; v_top int; v_stock bigint; v_test boolean;
  v_a public.rips_battle_players; v_b public.rips_battle_players; v_win int; v_res jsonb; v_len int; v_used int[]; v_min int; v_out int; v_free int[]; v_i int;
begin
  select * into b from public.rips_battles where id = p_battle for update;
  if not found or b.status in ('done', 'cancelled') then return; end if;

  if b.status = 'open' then
    select count(*) into v_n from public.rips_battle_players where battle_id = b.id;
    if v_n = 0 then update public.rips_battles set status = 'cancelled', done_at = now(), note = 'empty' where id = b.id;
    elsif v_n >= b.size then
      update public.rips_battle_players set ready = is_bot where battle_id = b.id;
      update public.rips_battles set status = 'ready', ready_deadline = now() + interval '90 seconds' where id = b.id;
    end if;
    return;
  end if;

  if b.status = 'ready' then
    if exists (select 1 from public.rips_battle_players where battle_id = b.id and not ready) then
      if now() > b.ready_deadline then                                          -- whoever did not press Ready gets their buy-in back and the seat reopens
        for pl in select * from public.rips_battle_players where battle_id = b.id and not ready loop
          perform public.rips_battle_refund(b.id, pl.seat, 'Battle: did not ready up');
        end loop;
        update public.rips_battle_players set ready = false where battle_id = b.id;
        update public.rips_battles set status = 'open', ready_deadline = null where id = b.id;
        if not exists (select 1 from public.rips_battle_players where battle_id = b.id and not is_bot) then
          update public.rips_battles set status = 'cancelled', done_at = now(), note = 'empty' where id = b.id;
        end if;
      end if;
      return;
    end if;
    -- everyone is ready: every seat pulls now
    v_test := b.klass = 'test';
    select coalesce(sum(qty), 0) into v_stock from public.rips_cards where game_id = b.game_id and not deleted and tier <> 'grand';
    if (not v_test and v_stock < b.size) or v_stock <= 0 or not exists (select 1 from public.rips_games where id = b.game_id and not deleted and battle) then
      for pl in select * from public.rips_battle_players where battle_id = b.id loop perform public.rips_battle_refund(b.id, pl.seat, 'Battle cancelled: pack sold out'); end loop;
      update public.rips_battles set status = 'cancelled', done_at = now(), note = 'This battle pack ran out of cards. Everyone was refunded.' where id = b.id;
      return;
    end if;
    for pl in select * from public.rips_battle_players where battle_id = b.id order by seat loop
      p := public.rips_battle_pull(pl.customer_id, b.game_id, 'battle' || b.id || '-' || pl.seat, b.price_cents, b.id);
      update public.rips_battle_players set pull_id = p.id, value_cents = p.value_cents, last_seen = now() where battle_id = b.id and seat = pl.seat;
    end loop;
    update public.rips_battles set status = 'reveal', started_at = now(), reveal_until = now() + interval '11 seconds' where id = b.id;
    return;
  end if;

  if b.status = 'reveal' then
    if now() < b.reveal_until then return; end if;
    select max(value_cents) into v_top from public.rips_battle_players where battle_id = b.id;
    select count(*) into v_n from public.rips_battle_players where battle_id = b.id and value_cents = v_top;
    if v_n = 1 then
      perform public.rips_battle_finish(b.id, (select seat from public.rips_battle_players where battle_id = b.id and value_cents = v_top));
    else
      update public.rips_battle_players set alive = (value_cents = v_top), out_reason = case when value_cents = v_top then null else 'lost' end, score = 0, last_seen = now() where battle_id = b.id;
      perform public.rips_battle_round(b.id);
    end if;
    return;
  end if;

  -- tie-break
  update public.rips_battle_players set alive = false, out_reason = 'forfeit' where battle_id = b.id and alive and not is_bot and last_seen < now() - interval '15 seconds';
  if found then
    select count(*) into v_n from public.rips_battle_players where battle_id = b.id and alive;
    if v_n = 0 then            -- everyone walked away: the last to be seen takes it
      perform public.rips_battle_finish(b.id, (select seat from public.rips_battle_players where battle_id = b.id and out_reason = 'forfeit' order by last_seen desc, seat limit 1)); return;
    elsif v_n = 1 then perform public.rips_battle_finish(b.id, (select seat from public.rips_battle_players where battle_id = b.id and alive)); return;
    elsif b.tb_result is null then perform public.rips_battle_round(b.id); return;      -- restart the round without them
    end if;
  end if;

  if b.tb_result is not null then                                               -- a result is on screen
    if now() < b.tb_show_until then return; end if;
    select count(*) into v_n from public.rips_battle_players where battle_id = b.id and alive;
    if v_n = 1 then perform public.rips_battle_finish(b.id, (select seat from public.rips_battle_players where battle_id = b.id and alive));
    else perform public.rips_battle_round(b.id); end if;
    return;
  end if;

  -- collecting choices: bots choose after a beat; anyone still thinking at the deadline gets a random choice
  if b.tb_kind = 'rps' then
    update public.rips_battle_players set pick = (array['rock','paper','scissors'])[1 + floor(random() * 3)::int]
      where battle_id = b.id and alive and pick is null and ((is_bot and now() > b.tb_started + interval '1200 milliseconds') or now() > b.tb_deadline);
    if exists (select 1 from public.rips_battle_players where battle_id = b.id and alive and pick is null) then return; end if;
    select * into v_a from public.rips_battle_players where battle_id = b.id and alive order by seat limit 1;
    select * into v_b from public.rips_battle_players where battle_id = b.id and alive order by seat desc limit 1;
    v_win := case when v_a.pick = v_b.pick then null
                  when (v_a.pick, v_b.pick) in (('rock','scissors'), ('paper','rock'), ('scissors','paper')) then v_a.seat else v_b.seat end;
    if v_win is not null then update public.rips_battle_players set score = score + 1 where battle_id = b.id and seat = v_win; end if;
    if exists (select 1 from public.rips_battle_players where battle_id = b.id and alive and score >= 3) then
      update public.rips_battle_players set alive = false, out_reason = 'rps' where battle_id = b.id and alive and score < 3;
    end if;
    update public.rips_battles set tb_result = jsonb_build_object('picks', jsonb_build_object(v_a.seat::text, v_a.pick, v_b.seat::text, v_b.pick), 'win', v_win),
           tb_show_until = now() + interval '4500 milliseconds' where id = b.id;
  else
    -- straws: each player takes a different straw; lengths are decided only now, at random, and have nothing to do with how the straws looked
    select count(*) into v_n from public.rips_battle_players where battle_id = b.id and alive;
    if now() > b.tb_deadline or exists (select 1 from public.rips_battle_players where battle_id = b.id and alive and is_bot and pick is null and now() > b.tb_started + interval '1200 milliseconds') then
      for pl in select * from public.rips_battle_players where battle_id = b.id and alive and pick is null and (is_bot or now() > b.tb_deadline) order by random() loop
        select array_agg(i) into v_free from generate_series(0, v_n - 1) i where i::text not in (select pick from public.rips_battle_players where battle_id = b.id and alive and pick is not null);
        update public.rips_battle_players set pick = v_free[1 + floor(random() * array_length(v_free, 1))::int]::text where battle_id = b.id and seat = pl.seat;
      end loop;
    end if;
    if exists (select 1 from public.rips_battle_players where battle_id = b.id and alive and pick is null) then return; end if;
    v_res := '{}'::jsonb; v_used := '{}'; v_min := null;
    for pl in select * from public.rips_battle_players where battle_id = b.id and alive order by seat loop
      loop v_len := 20 + floor(random() * 80)::int; exit when not (v_len = any(v_used)); end loop;      -- tenths of an inch, all different
      v_used := v_used || v_len;
      v_res := v_res || jsonb_build_object(pl.seat::text, jsonb_build_object('straw', pl.pick::int, 'len', v_len));
      if v_min is null or v_len < v_min then v_min := v_len; v_out := pl.seat; end if;
    end loop;
    update public.rips_battle_players set alive = false, out_reason = 'straw' where battle_id = b.id and seat = v_out;
    update public.rips_battles set tb_result = jsonb_build_object('straws', v_res, 'out', v_out), tb_show_until = now() + interval '6500 milliseconds' where id = b.id;
  end if;
end $$;

create or replace function public.rips_battle_json(p_battle bigint, p_me bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare b public.rips_battles; g public.rips_games; v_players jsonb; v_show boolean; v_tb jsonb := null;
begin
  select * into b from public.rips_battles where id = p_battle;
  if not found then return null; end if;
  select * into g from public.rips_games where id = b.game_id;
  v_show := b.status in ('reveal', 'tiebreak', 'done');
  select coalesce(jsonb_agg(jsonb_build_object('seat', pl.seat, 'name', case when pl.is_bot then c.name else public.rips_short_name(c.name) end, 'me', pl.customer_id = p_me, 'bot', pl.is_bot,
           'ready', pl.ready, 'alive', pl.alive, 'out', pl.out_reason, 'score', pl.score,
           'picked', pl.pick is not null, 'pick', case when pl.customer_id = p_me then pl.pick else null end,
           'away', (not pl.is_bot and pl.last_seen < now() - interval '5 seconds'),
           'card', case when v_show and p.id is not null then jsonb_build_object('name', p.card_name, 'photo_url', p.photo_url, 'tier', p.tier, 'value_cents', p.value_cents, 'buyback_cents', p.buyback_cents) else null end)
           order by pl.seat), '[]'::jsonb) into v_players
    from public.rips_battle_players pl join public.rips_customers c on c.id = pl.customer_id left join public.rips_pulls p on p.id = pl.pull_id
   where pl.battle_id = b.id;
  if b.status = 'tiebreak' or (b.status = 'done' and b.tb_kind is not null) then
    v_tb := jsonb_build_object('kind', b.tb_kind, 'round', b.tb_round, 'deadline', b.tb_deadline, 'show_until', b.tb_show_until, 'result', b.tb_result,
              'straws', (select count(*) from public.rips_battle_players where battle_id = b.id and (alive or (b.tb_result->>'out')::int = seat)),
              'taken', (select coalesce(jsonb_agg(pick::int), '[]'::jsonb) from public.rips_battle_players where battle_id = b.id and alive and pick is not null and b.tb_kind = 'straws' and b.tb_result is null));
  end if;
  return jsonb_build_object('id', b.id, 'status', b.status, 'size', b.size, 'price_cents', b.price_cents, 'klass', b.klass, 'game_id', b.game_id, 'game', g.name,
           'players', v_players, 'ready_deadline', b.ready_deadline, 'started_at', b.started_at, 'reveal_until', b.reveal_until, 'tb', v_tb,
           'winner_seat', b.winner_seat, 'note', b.note, 'now', now());
end $$;

-- the battle a customer is currently in (not finished), if any
create or replace function public.rips_battle_mine(p_customer bigint) returns bigint language sql stable security definer set search_path = public as $$
  select b.id from public.rips_battle_players pl join public.rips_battles b on b.id = pl.battle_id
   where pl.customer_id = p_customer and b.status in ('open', 'ready', 'reveal', 'tiebreak') order by b.id desc limit 1 $$;

create or replace function public.rips_battle_home(p_token text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; v_k text; v_games jsonb; v_lob jsonb; v_mine bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id; v_k := public.rips_klass(c);
  select coalesce(jsonb_agg(public.rips_game_json(g, false) order by g.price_cents, g.id), '[]'::jsonb) into v_games
    from public.rips_games g where not g.deleted and g.battle and g.price_cents > 0 and (g.status = 'live' or (c.is_test and g.status in ('draft', 'paused')));
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'game_id', b.game_id, 'size', b.size, 'price_cents', b.price_cents, 'status', b.status,
           'players', (select coalesce(jsonb_agg(case when pl.is_bot then k.name else public.rips_short_name(k.name) end order by pl.seat), '[]'::jsonb)
                         from public.rips_battle_players pl join public.rips_customers k on k.id = pl.customer_id where pl.battle_id = b.id)) order by b.id), '[]'::jsonb) into v_lob
    from public.rips_battles b where b.status = 'open' and b.klass = v_k;
  v_mine := public.rips_battle_mine(v_id);
  return jsonb_build_object('ok', true, 'games', v_games, 'lobbies', v_lob, 'mine', v_mine, 'credits_cents', c.credits_cents,
           'recent', (select coalesce(jsonb_agg(x order by (x->>'id')::bigint desc), '[]'::jsonb) from (
              select jsonb_build_object('id', b.id, 'game', g.name, 'size', b.size, 'winner', case when w.is_bot then k.name else public.rips_short_name(k.name) end,
                       'pot_cents', (select coalesce(sum(value_cents), 0) from public.rips_battle_players where battle_id = b.id)) as x
                from public.rips_battles b join public.rips_games g on g.id = b.game_id
                join public.rips_battle_players w on w.battle_id = b.id and w.seat = b.winner_seat join public.rips_customers k on k.id = w.customer_id
               where b.status = 'done' and b.klass = v_k order by b.id desc limit 6) q));
end $$;

-- join a named lobby, or (p_battle null) the oldest open lobby of that pack and size, or open a new one. The buy-in is taken now and held.
create or replace function public.rips_battle_join(p_token text, p_game bigint, p_size int, p_battle bigint default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); c public.rips_customers; g public.rips_games; b public.rips_battles; v_k text; v_seat int; v_mine bigint;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into c from public.rips_customers where id = v_id for update; v_k := public.rips_klass(c);
  v_mine := public.rips_battle_mine(v_id);
  if v_mine is not null then return jsonb_build_object('ok', true, 'battle', v_mine, 'already', true); end if;
  if p_battle is not null then
    select * into b from public.rips_battles where id = p_battle and status = 'open' and klass = v_k for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'That match just filled up. Pick another or start a new one.'); end if;
  else
    if p_size is null or p_size < 2 or p_size > 10 then return jsonb_build_object('ok', false, 'error', 'Choose 2 to 10 players.'); end if;
    select * into b from public.rips_battles x where x.game_id = p_game and x.size = p_size and x.status = 'open' and x.klass = v_k
       and (select count(*) from public.rips_battle_players where battle_id = x.id) < x.size order by x.id limit 1 for update skip locked;
  end if;
  select * into g from public.rips_games where id = coalesce(b.game_id, p_game) and not deleted and battle;
  if not found then return jsonb_build_object('ok', false, 'error', 'Battle pack not found.'); end if;
  if g.status <> 'live' and not c.is_test then return jsonb_build_object('ok', false, 'error', 'This battle is not available right now.'); end if;
  if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'This battle is not priced yet.'); end if;
  if b.id is null then
    insert into public.rips_battles (game_id, size, klass, price_cents) values (g.id, p_size, v_k, g.price_cents) returning * into b;
  end if;
  if (select count(*) from public.rips_battle_players where battle_id = b.id) >= b.size then return jsonb_build_object('ok', false, 'error', 'That match just filled up. Pick another or start a new one.'); end if;
  if c.credits_cents < b.price_cents then return jsonb_build_object('ok', false, 'error', 'Not enough credits for the ' || '$' || to_char(b.price_cents / 100.0, 'FM999999990.00') || ' buy-in.'); end if;
  select min(s) into v_seat from generate_series(1, b.size) s where s not in (select seat from public.rips_battle_players where battle_id = b.id);
  insert into public.rips_battle_players (battle_id, seat, customer_id) values (b.id, v_seat, v_id);
  perform public.rips_move(v_id, -b.price_cents::bigint, 'buy', 'Battle: ' || g.name, null, null);
  if not c.is_test then update public.rips_customers set locked_cents = greatest(0, locked_cents - b.price_cents) where id = v_id; end if;
  perform public.rips_battle_tick(b.id);
  return jsonb_build_object('ok', true, 'battle', b.id);
end $$;

-- leave before the cards are pulled: buy-in comes back
create or replace function public.rips_battle_leave(p_token text, p_battle bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); b public.rips_battles; v_seat int;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into b from public.rips_battles where id = p_battle for update;
  select seat into v_seat from public.rips_battle_players where battle_id = p_battle and customer_id = v_id;
  if v_seat is null then return jsonb_build_object('ok', true); end if;
  if b.status not in ('open', 'ready') then return jsonb_build_object('ok', false, 'error', 'The cards are already out. This battle has to finish.'); end if;
  perform public.rips_battle_refund(b.id, v_seat, 'Left battle before it started');
  update public.rips_battle_players set ready = false where battle_id = b.id;
  update public.rips_battles set status = 'open', ready_deadline = null where id = b.id;
  if not exists (select 1 from public.rips_battle_players where battle_id = b.id and not is_bot) then
    update public.rips_battles set status = 'cancelled', done_at = now(), note = 'empty' where id = b.id;
  end if;
  return jsonb_build_object('ok', true, 'credits_cents', (select credits_cents from public.rips_customers where id = v_id));
end $$;

create or replace function public.rips_battle_ready(p_token text, p_battle bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token);
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.rips_battles where id = p_battle and status = 'ready' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Not ready to start yet.'); end if;
  update public.rips_battle_players set ready = true, last_seen = now() where battle_id = p_battle and customer_id = v_id;
  perform public.rips_battle_tick(p_battle);
  return jsonb_build_object('ok', true, 'battle', public.rips_battle_json(p_battle, v_id));
end $$;

-- a tie-break choice: a straw number, or rock / paper / scissors. Hidden from the others until everyone has chosen.
create or replace function public.rips_battle_pick(p_token text, p_battle bigint, p_pick text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); b public.rips_battles; pl public.rips_battle_players; v_n int;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into b from public.rips_battles where id = p_battle for update;
  select * into pl from public.rips_battle_players where battle_id = p_battle and customer_id = v_id;
  if not found or b.status <> 'tiebreak' or not pl.alive or b.tb_result is not null then return jsonb_build_object('ok', false, 'error', 'Not your turn.'); end if;
  if pl.pick is not null then return jsonb_build_object('ok', false, 'error', 'You already chose.'); end if;
  if b.tb_kind = 'rps' then
    if p_pick not in ('rock', 'paper', 'scissors') then return jsonb_build_object('ok', false, 'error', 'Bad choice.'); end if;
  else
    select count(*) into v_n from public.rips_battle_players where battle_id = p_battle and alive;
    if coalesce(p_pick, '') !~ '^\d$' or p_pick::int >= v_n then return jsonb_build_object('ok', false, 'error', 'Bad choice.'); end if;
    if exists (select 1 from public.rips_battle_players where battle_id = p_battle and alive and pick = p_pick) then return jsonb_build_object('ok', false, 'error', 'Someone grabbed that straw. Pick another.'); end if;
  end if;
  update public.rips_battle_players set pick = p_pick, last_seen = now() where battle_id = p_battle and seat = pl.seat;
  perform public.rips_battle_tick(p_battle);
  return jsonb_build_object('ok', true, 'battle', public.rips_battle_json(p_battle, v_id));
end $$;

-- every player polls this about once a second: it marks them present, moves the battle forward and returns what to show
create or replace function public.rips_battle_state(p_token text, p_battle bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token);
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_battle_players set last_seen = now() where battle_id = p_battle and customer_id = v_id;
  if not found and not exists (select 1 from public.rips_battles where id = p_battle and status = 'cancelled') then return jsonb_build_object('ok', false, 'error', 'You are not in this battle.'); end if;
  perform public.rips_battle_tick(p_battle);
  return jsonb_build_object('ok', true, 'battle', public.rips_battle_json(p_battle, v_id), 'credits_cents', (select credits_cents from public.rips_customers where id = v_id));
end $$;

-- test and demo sessions only: fill the empty seats with practice opponents so staff can try a battle alone
create or replace function public.rips_battle_bots(p_token text, p_battle bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); b public.rips_battles; v_seat int; v_bot bigint; v_names text[] := array['Ace Bot','Blaze Bot','Comet Bot','Dash Bot','Echo Bot','Flash Bot','Ghost Bot','Hawk Bot','Jinx Bot']; v_i int := 0;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select * into b from public.rips_battles where id = p_battle and status = 'open' and klass = 'test' for update;
  if not found or not exists (select 1 from public.rips_battle_players where battle_id = p_battle and customer_id = v_id) then return jsonb_build_object('ok', false, 'error', 'Practice opponents are for test and demo battles only.'); end if;
  for v_seat in select s from generate_series(1, b.size) s where s not in (select seat from public.rips_battle_players where battle_id = b.id) loop
    loop
      v_i := v_i + 1;
      select id into v_bot from public.rips_customers where phone = 'bot:' || v_i;
      if v_bot is null then insert into public.rips_customers (phone, name, pin_hash, is_test, staff_user) values ('bot:' || v_i, v_names[v_i], '-', true, 'bot') returning id into v_bot; end if;
      exit when not exists (select 1 from public.rips_battle_players pl join public.rips_battles x on x.id = pl.battle_id where pl.customer_id = v_bot and x.status in ('open','ready','reveal','tiebreak'));
      exit when v_i >= 9;
    end loop;
    insert into public.rips_battle_players (battle_id, seat, customer_id, is_bot, ready) values (b.id, v_seat, v_bot, true, true);
  end loop;
  perform public.rips_battle_tick(b.id);
  return jsonb_build_object('ok', true);
end $$;

-- keeps abandoned battles moving even when nobody has the screen open (run every minute by the scheduler)
create or replace function public.rips_battle_sweep() returns int language plpgsql security definer set search_path = public, extensions as $$
declare v bigint; v_n int := 0;
begin
  for v in select id from public.rips_battles where status in ('ready', 'reveal', 'tiebreak') loop perform public.rips_battle_tick(v); v_n := v_n + 1; end loop;
  return v_n;
end $$;

create or replace function public.rips_staff_game_battle(p_user text, p_pass text, p_game bigint, p_on boolean) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if not coalesce(p_on, false) and exists (select 1 from public.rips_battles where game_id = p_game and status in ('open','ready','reveal','tiebreak')) then
    return jsonb_build_object('ok', false, 'error', 'Players are in a battle on this pack right now. Try again when it is finished.'); end if;
  update public.rips_games set battle = coalesce(p_on, false) where id = p_game and not deleted;
  return jsonb_build_object('ok', true);
end $$;

-- small edits to existing functions, made in place so nothing else about them changes
do $do$
declare r record; q record; v_def text;
begin
  create temp table _p (fn text, a text, b text, ord serial) on commit drop;
  insert into _p (fn, a, b) values
  ('rips_game_json', $a$'category_id', g.category_id, 'price_cents', g.price_cents,$a$, $a$'category_id', g.category_id, 'battle', g.battle, 'price_cents', g.price_cents,$a$),
  ('rips_buy', $a$  if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'This pack is not priced yet.'); end if;$a$,
               $a$  if g.price_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'This pack is not priced yet.'); end if;
  if g.battle then return jsonb_build_object('ok', false, 'error', 'This is a Battle Arena pack. Open it from the Battle tab.'); end if;$a$),
  ('rips_state', $a$from public.rips_games g where not g.deleted and g.price_cents > 0 and (g.status$a$, $a$from public.rips_games g where not g.deleted and not g.battle and g.price_cents > 0 and (g.status$a$),
  ('rips_state', $a$'cashtag', (select cashtag from public.rips_settings where id = 1), 'now', now());$a$,
                 $a$'cashtag', (select cashtag from public.rips_settings where id = 1), 'now', now(),
                            'battle', (select jsonb_build_object('id', b.id, 'status', b.status) from public.rips_battles b where b.id = public.rips_battle_mine(v_id)),
                            'battle_on', exists (select 1 from public.rips_games where battle and not deleted and status = 'live'));$a$),
  ('rips_staff_customers', $a$from public.rips_pulls p where p.customer_id = c.id) t on true$a$,
                           $a$from public.rips_pulls p where p.customer_id = c.id and p.battle_id is null) t0 on true
    left join lateral (select t0.packs + coalesce(count(*) filter (where p.puller_id = c.id), 0) as packs,
                              t0.spent + coalesce(sum(p.price_cents) filter (where p.puller_id = c.id), 0) as spent,
                              greatest(t0.best, coalesce(max(p.value_cents) filter (where p.customer_id = c.id), 0)) as best,
                              t0.won + coalesce(sum(case when p.decision = 'sold' then p.buyback_cents else p.value_cents end) filter (where p.customer_id = c.id), 0) as won,
                              count(distinct p.battle_id) filter (where p.puller_id = c.id) as battles,
                              (select count(*) from public.rips_battle_players w join public.rips_battles x on x.id = w.battle_id and x.winner_seat = w.seat where w.customer_id = c.id and x.status = 'done') as battle_wins
                         from public.rips_pulls p where p.battle_id is not null and (p.customer_id = c.id or p.puller_id = c.id)) t on true$a$),
  ('rips_staff_customers', $a$'net_cents', t.won - t.spent, 'best_cents', t.best,$a$, $a$'net_cents', t.won - t.spent, 'best_cents', t.best, 'battles', t.battles, 'battle_wins', t.battle_wins,$a$);
  for r in select fn from _p group by fn loop
    if (select count(*) from pg_proc where proname = r.fn and pronamespace = 'public'::regnamespace) <> 1 then raise exception 'expected exactly one %', r.fn; end if;
    select pg_get_functiondef(oid) into v_def from pg_proc where proname = r.fn and pronamespace = 'public'::regnamespace;
    for q in select * from _p where fn = r.fn order by ord loop
      if position(q.b in v_def) > 0 then continue; end if;                       -- already applied
      if position(q.a in v_def) = 0 then raise exception 'pattern not found in %: %', r.fn, left(q.a, 60); end if;
      v_def := replace(v_def, q.a, q.b);
    end loop;
    execute v_def;
  end loop;
end $do$;

do $$ declare f text; begin
  foreach f in array array['rips_klass(public.rips_customers)','rips_short_name(text)','rips_battle_pull(bigint,bigint,text,int,bigint)','rips_battle_refund(bigint,int,text)','rips_battle_finish(bigint,int)',
    'rips_battle_round(bigint)','rips_battle_tick(bigint)','rips_battle_json(bigint,bigint)','rips_battle_mine(bigint)','rips_battle_sweep()',
    'rips_battle_home(text)','rips_battle_join(text,bigint,int,bigint)','rips_battle_leave(text,bigint)','rips_battle_ready(text,bigint)','rips_battle_pick(text,bigint,text)',
    'rips_battle_state(text,bigint)','rips_battle_bots(text,bigint)','rips_staff_game_battle(text,text,bigint,boolean)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['rips_battle_home(text)','rips_battle_join(text,bigint,int,bigint)','rips_battle_leave(text,bigint)','rips_battle_ready(text,bigint)','rips_battle_pick(text,bigint,text)',
    'rips_battle_state(text,bigint)','rips_battle_bots(text,bigint)','rips_staff_game_battle(text,text,bigint,boolean)'] loop
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'rips-battle-sweep';
    perform cron.schedule('rips-battle-sweep', '* * * * *', 'select public.rips_battle_sweep()');
  end if;
end $$;
