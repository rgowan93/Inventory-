-- House Rips: a pack can be a standard pack, a Battle Arena pack, or both at once.
-- Safe to run more than once.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'rips_games' and column_name = 'standard') then
    alter table public.rips_games add column standard boolean not null default true;
    update public.rips_games set standard = false where battle;          -- packs already switched to battle stay battle-only
  end if;
end $$;

create or replace function public.rips_staff_game_modes(p_user text, p_pass text, p_game bigint, p_standard boolean, p_battle boolean) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if not coalesce(p_standard, false) and not coalesce(p_battle, false) then return jsonb_build_object('ok', false, 'error', 'Keep at least one box checked.'); end if;
  if not coalesce(p_battle, false) and exists (select 1 from public.rips_battles where game_id = p_game and status in ('open','ready','reveal','tiebreak')) then
    return jsonb_build_object('ok', false, 'error', 'Players are in a battle on this pack right now. Try again when it is finished.'); end if;
  update public.rips_games set standard = coalesce(p_standard, false), battle = coalesce(p_battle, false) where id = p_game and not deleted;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pack not found.'); end if;
  return jsonb_build_object('ok', true);
end $$;
-- the older single switch (still used by staff pages that have not refreshed): battle-only or standard-only
create or replace function public.rips_staff_game_battle(p_user text, p_pass text, p_game bigint, p_on boolean) returns jsonb language sql security definer set search_path = public, extensions as $$
  select public.rips_staff_game_modes(p_user, p_pass, p_game, not coalesce(p_on, false), coalesce(p_on, false)) $$;
revoke all on function public.rips_staff_game_modes(text, text, bigint, boolean, boolean) from public, anon, authenticated;
grant execute on function public.rips_staff_game_modes(text, text, bigint, boolean, boolean) to anon, authenticated;

do $do$
declare r record; q record; v_def text;
begin
  create temp table _p (fn text, a text, b text, ord serial) on commit drop;
  insert into _p (fn, a, b) values
  ('rips_game_json', $a$'battle', g.battle, 'price_cents', g.price_cents,$a$, $a$'battle', g.battle, 'standard', g.standard, 'price_cents', g.price_cents,$a$),
  ('rips_buy', $a$  if g.battle then return jsonb_build_object($a$, $a$  if not g.standard then return jsonb_build_object($a$),
  ('rips_state', $a$where not g.deleted and not g.battle and g.price_cents > 0$a$, $a$where not g.deleted and g.standard and g.price_cents > 0$a$);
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
