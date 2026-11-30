-- House Rips: (1) cards are no longer counted down - every card stays in the pool at its set chance and is sourced when redeemed;
-- (2) recent hits feed per pack; (3) "Rip" opening style with up to 5 backgrounds per pack; (4) pack counters work in test mode.
-- Safe to run more than once.
alter table public.rips_games add column if not exists rip_bgs text[] not null default '{}';

create or replace function public.rips_staff_game_bgs(p_user text, p_pass text, p_game bigint, p_urls jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v text[];
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(array_agg(x), '{}') into v from jsonb_array_elements_text(coalesce(p_urls, '[]'::jsonb)) x where x ~ '^https://[^[:space:]]+$' and length(x) <= 500;
  if coalesce(array_length(v, 1), 0) > 5 then return jsonb_build_object('ok', false, 'error', 'A pack can have up to 5 backgrounds.'); end if;
  update public.rips_games set rip_bgs = v where id = p_game and not deleted;
  return jsonb_build_object('ok', true);
end $$;

-- test sessions see the counters move with their own test opens (real customers only ever see real play)
create or replace function public.rips_since_json(p_game bigint, p_test boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select case when not coalesce(p_test, false) then '{}'::jsonb else jsonb_build_object(
    'opened', (select count(*) from public.rips_pulls where game_id = p_game),
    'since', (select jsonb_object_agg(t.tier, (select count(*) from public.rips_pulls p where p.game_id = p_game
                and p.id > coalesce((select max(id) from public.rips_pulls q where q.game_id = p_game and q.tier = t.tier), 0)))
                from (values ('floor'),('mid'),('legendary'),('grand')) as t(tier))) end $$;

-- recent hits (mid tier and up) on a pack, newest first; p_before pages further back
create or replace function public.rips_hits(p_token text, p_game bigint, p_before bigint default null) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint := public.rips_cust(p_token); v_test boolean; v jsonb;
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select is_test into v_test from public.rips_customers where id = v_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.card_name, 'photo_url', h.photo_url, 'tier', h.tier, 'value_cents', h.value_cents, 'at', h.created_at,
           'by', case when c.staff_user = 'bot' then c.name else public.rips_short_name(c.name) end) order by h.id desc), '[]'::jsonb) into v
    from (select * from public.rips_pulls p where p.game_id = p_game and p.tier in ('mid', 'legendary', 'grand') and (v_test or not p.is_test)
             and (p_before is null or p.id < p_before) order by p.id desc limit 30) h
    join public.rips_customers c on c.id = coalesce(h.puller_id, h.customer_id);
  return jsonb_build_object('ok', true, 'hits', v, 'now', now());
end $$;

do $do$
declare r record; q record; v_def text;
begin
  create temp table _p (fn text, a text, b text, ord serial) on commit drop;
  insert into _p (fn, a, b) values
  ('rips_staff_game_save', $a$where x in ('reel','wheel','pick','vault');$a$, $a$where x in ('reel','wheel','pick','vault','rip');$a$),
  ('rips_game_json', $a$'reveals', to_jsonb(g.reveals),$a$, $a$'reveals', to_jsonb(g.reveals), 'rip_bgs', to_jsonb(g.rip_bgs),$a$),
  ('rips_buy', $a$update public.rips_cards set qty = qty - 1 where id = v_pick.id returning qty into v_left;$a$, $a$v_left := 1;   -- stock is not counted down any more$a$),
  ('rips_buy', $a$'game', public.rips_game_json(g, false));$a$, $a$'game', public.rips_game_json(g, false) || public.rips_since_json(g.id, c.is_test));$a$),
  ('rips_battle_pull', $a$update public.rips_cards set qty = qty - 1 where id = v_pick.id returning qty into v_left;$a$, $a$v_left := 1;   -- stock is not counted down any more$a$),
  ('rips_decide', $a$update public.rips_cards set qty = qty + 1 where id = p.card_id returning qty into v_q;$a$, $a$v_q := 2;   -- stock is not counted$a$),
  ('rips_auto_sell', $a$update public.rips_cards set qty = qty + 1 where id = p.card_id returning qty into v_q;$a$, $a$v_q := 2;   -- stock is not counted$a$),
  ('rips_beta_undo', $a$update public.rips_cards set qty = qty + 1 where id = p.card_id;$a$, $a$null;   -- stock is not counted$a$),
  ('rips_battle_tick', $a$if v_stock < (select count(*) from public.rips_battle_players sp join public.rips_customers sk on sk.id = sp.customer_id where sp.battle_id = b.id and not sk.is_test) or v_stock <= 0$a$, $a$if v_stock <= 0$a$),
  ('rips_state', $a$select coalesce(jsonb_agg(public.rips_game_json(g, false) order by g.price_cents, g.id), '[]'::jsonb) into v_games$a$,
                 $a$select coalesce(jsonb_agg(public.rips_game_json(g, false) || public.rips_since_json(g.id, v_test) order by g.price_cents, g.id), '[]'::jsonb) into v_games$a$);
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
  foreach f in array array['rips_staff_game_bgs(text,text,bigint,jsonb)','rips_since_json(bigint,boolean)','rips_hits(text,bigint,bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  grant execute on function public.rips_staff_game_bgs(text,text,bigint,jsonb) to anon, authenticated;
  grant execute on function public.rips_hits(text,bigint,bigint) to anon, authenticated;
end $$;
