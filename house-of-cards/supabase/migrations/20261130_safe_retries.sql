-- Safe retries for Show Stats: every tally tap and every saved sale carries a one-time id.
-- If the phone loses signal after the server saved it and the app sends it again, the
-- server recognises the id and does NOT count it twice. Also raises the staff device
-- limit from 10 to 30 so one staff login can stay signed in on every phone, tablet and
-- computer at once.

create table if not exists public.show_ops (
  op_id text primary key,
  created_at timestamptz not null default now()
);
alter table public.show_ops enable row level security;
revoke all on public.show_ops from anon, authenticated;

-- true = this id was already applied (skip the change)
create or replace function public.show_op_seen(p_op text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_op,'') = '' then return false; end if;
  delete from public.show_ops where created_at < now() - interval '14 days';
  insert into public.show_ops (op_id) values (left(p_op, 80)) on conflict do nothing;
  return not found;
end $$;
revoke all on function public.show_op_seen(text) from public, anon, authenticated;

drop function if exists public.show_tally_bump(text, text, bigint, text, integer);
create or replace function public.show_tally_bump(p_user text, p_pass text, p_show bigint, p_box text, p_delta integer, p_op text default null)
returns jsonb language plpgsql security definer as $$
declare v_count int;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.live_shows where id = p_show and status = 'live' for share;
  if not found then return jsonb_build_object('ok', false, 'error', 'Show is not live'); end if;
  if p_box not in ('cash','cashapp','venmo','paypal','square','zelle_reggie','zelle_manny','zelle_hailey','free') then return jsonb_build_object('ok', false, 'error', 'Bad box'); end if;
  if p_delta not between -50 and 50 then return jsonb_build_object('ok', false, 'error', 'Bad delta'); end if;
  if public.show_op_seen(p_op) then
    return jsonb_build_object('ok', true, 'dup', true, 'count', coalesce((select count from public.show_tallies where show_id = p_show and box = p_box), 0));
  end if;
  insert into public.show_tallies (show_id, box, count) values (p_show, p_box, greatest(0, p_delta))
  on conflict (show_id, box) do update set count = greatest(0, public.show_tallies.count + p_delta)
  returning count into v_count;
  return jsonb_build_object('ok', true, 'count', v_count);
end $$;

drop function if exists public.prize_play_bump(text, text, bigint, text, integer);
create or replace function public.prize_play_bump(p_user text, p_pass text, p_prize bigint, p_box text, p_delta integer, p_op text default null)
returns jsonb language plpgsql security definer as $$
declare v_show bigint; v_hit timestamptz; v_count int;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select show_id, hit_at into v_show, v_hit from public.show_prizes where id = p_prize;
  if v_show is null then return jsonb_build_object('ok', false, 'error', 'No such prize'); end if;
  if v_hit is not null then return jsonb_build_object('ok', false, 'error', 'That prize was already hit — start the next one.'); end if;
  perform 1 from public.live_shows where id = v_show and status = 'live' for share;
  if not found then return jsonb_build_object('ok', false, 'error', 'Show is not live'); end if;
  if p_box not in ('cash','cashapp','venmo','paypal','square','zelle_reggie','zelle_manny','zelle_hailey','free') then return jsonb_build_object('ok', false, 'error', 'Bad box'); end if;
  if p_delta not between -50 and 50 then return jsonb_build_object('ok', false, 'error', 'Bad delta'); end if;
  if public.show_op_seen(p_op) then
    return jsonb_build_object('ok', true, 'dup', true, 'count', coalesce((select count from public.prize_plays where prize_id = p_prize and box = p_box), 0));
  end if;
  insert into public.prize_plays (prize_id, box, count) values (p_prize, p_box, greatest(0, p_delta))
  on conflict (prize_id, box) do update set count = greatest(0, public.prize_plays.count + p_delta)
  returning count into v_count;
  return jsonb_build_object('ok', true, 'count', v_count);
end $$;

drop function if exists public.show_entry_add(text, text, bigint, text, text, integer, integer, text);
create or replace function public.show_entry_add(p_user text, p_pass text, p_show bigint, p_form text, p_person text, p_dir integer, p_amount_cents integer, p_photo text, p_op text default null)
returns jsonb language plpgsql security definer as $$
declare v_id bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.live_shows where id = p_show and status = 'live' for share;
  if not found then return jsonb_build_object('ok', false, 'error', 'Show is not live'); end if;
  if p_form not in ('cash','cashapp','venmo','paypal','zelle','square','trade') then return jsonb_build_object('ok', false, 'error', 'Bad payment form'); end if;
  if p_person not in ('reggie','manny','hailey') then return jsonb_build_object('ok', false, 'error', 'Bad person'); end if;
  if p_dir not in (1, -1) then return jsonb_build_object('ok', false, 'error', 'Bad direction'); end if;
  if coalesce(p_amount_cents, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Bad amount'); end if;
  if coalesce(trim(p_photo),'') = '' then return jsonb_build_object('ok', false, 'error', 'Photo required'); end if;
  if public.show_op_seen(p_op) then return jsonb_build_object('ok', true, 'dup', true); end if;
  insert into public.show_entries (show_id, pay_form, person, direction, amount_cents, photo_url, created_by)
  values (p_show, p_form, p_person, p_dir, p_amount_cents, p_photo, lower(trim(p_user)))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

drop function if exists public.show_txn_add(text, text, bigint, integer, text, jsonb);
create or replace function public.show_txn_add(p_user text, p_pass text, p_show bigint, p_dir integer, p_photo text, p_lines jsonb, p_op text default null)
returns jsonb language plpgsql security definer as $$
declare v_group text; v_line jsonb; v_form text; v_person text; v_amt integer; v_n integer;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  perform 1 from public.live_shows where id = p_show and status = 'live' for share;
  if not found then return jsonb_build_object('ok', false, 'error', 'Show is not live'); end if;
  if p_dir not in (1, -1) then return jsonb_build_object('ok', false, 'error', 'Bad direction'); end if;
  if coalesce(trim(p_photo),'') = '' then return jsonb_build_object('ok', false, 'error', 'Photo required'); end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then return jsonb_build_object('ok', false, 'error', 'Bad lines'); end if;
  v_n := jsonb_array_length(p_lines);
  if v_n < 1 or v_n > 12 then return jsonb_build_object('ok', false, 'error', 'Bad line count'); end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_form := v_line->>'form'; v_person := v_line->>'person'; v_amt := (v_line->>'amount_cents')::integer;
    if v_form not in ('cash','cashapp','venmo','paypal','zelle','square','trade') then return jsonb_build_object('ok', false, 'error', 'Bad payment form'); end if;
    if v_person not in ('reggie','manny','hailey') then return jsonb_build_object('ok', false, 'error', 'Bad person'); end if;
    if coalesce(v_amt, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Bad amount'); end if;
  end loop;
  if public.show_op_seen(p_op) then return jsonb_build_object('ok', true, 'dup', true); end if;
  v_group := gen_random_uuid()::text;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    insert into public.show_entries (show_id, pay_form, person, direction, amount_cents, photo_url, created_by, txn_group)
    values (p_show, v_line->>'form', v_line->>'person', p_dir, (v_line->>'amount_cents')::integer, p_photo, lower(trim(p_user)), v_group);
  end loop;
  return jsonb_build_object('ok', true, 'group', v_group, 'count', v_n);
end $$;

grant execute on function public.show_tally_bump(text, text, bigint, text, integer, text) to anon, authenticated;
grant execute on function public.prize_play_bump(text, text, bigint, text, integer, text) to anon, authenticated;
grant execute on function public.show_entry_add(text, text, bigint, text, text, integer, integer, text, text) to anon, authenticated;
grant execute on function public.show_txn_add(text, text, bigint, integer, text, jsonb, text) to anon, authenticated;

-- one staff login can stay signed in on up to 30 devices
create or replace function public.staff_device_register(p_user text, p_pass text, p_device text, p_name text)
returns text language plpgsql security definer as $$
declare n int;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return 'auth'; end if;
  if coalesce(trim(p_device),'') = '' then return 'bad'; end if;
  if exists (select 1 from public.staff_devices where device_id = p_device) then
    update public.staff_devices set username = lower(trim(p_user)), last_seen = now(), device_name = coalesce(p_name, device_name) where device_id = p_device;
    return 'ok';
  end if;
  delete from public.staff_devices where username = lower(trim(p_user)) and coalesce(last_seen, now()) < now() - interval '60 days';
  select count(*) into n from public.staff_devices where username = lower(trim(p_user));
  if n >= 30 then return 'limit'; end if;
  insert into public.staff_devices (username, device_id, device_name) values (lower(trim(p_user)), p_device, p_name);
  return 'ok';
end $$;
