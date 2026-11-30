-- House Rips: staff in test or demo mode can battle beta testers (one shared practice pool).
-- Real customers are still never matched with test or beta players. Safe to run more than once.
create or replace function public.rips_klass(c public.rips_customers) returns text language sql immutable as $$
  select case when c.is_test or c.is_beta then 'test' else 'real' end $$;
update public.rips_battles set klass = 'test' where klass = 'beta';

do $do$
declare r record; q record; v_def text;
begin
  create temp table _p (fn text, a text, b text, ord serial) on commit drop;
  insert into _p (fn, a, b) values
  -- only the seats that draw from real stock (beta testers) need a card in stock
  ('rips_battle_tick', $a$if (not v_test and v_stock < b.size) or v_stock <= 0$a$,
                       $a$if v_stock < (select count(*) from public.rips_battle_players sp join public.rips_customers sk on sk.id = sp.customer_id where sp.battle_id = b.id and not sk.is_test) or v_stock <= 0$a$),
  -- practice opponents stay a staff tool
  ('rips_battle_bots', $a$if not found or not exists (select 1 from public.rips_battle_players where battle_id = p_battle and customer_id = v_id) then$a$,
                       $a$if not found or not exists (select 1 from public.rips_battle_players where battle_id = p_battle and customer_id = v_id) or not (select is_test from public.rips_customers where id = v_id) then$a$);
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
