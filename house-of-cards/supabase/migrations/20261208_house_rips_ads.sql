-- House Rips: advertisements library for staff (videos to share on social media / by text).
-- Safe to run more than once.
create table if not exists public.rips_ads (
  id bigint generated always as identity primary key,
  name text not null,
  video_url text not null,
  created_by text,
  created_at timestamptz not null default now(),
  deleted boolean not null default false
);
alter table public.rips_ads enable row level security;
revoke all on public.rips_ads from public, anon, authenticated;

insert into public.rips_ads (name, video_url, created_by)
select 'Test advertisement', 'houserips/ads/test-advertisement.mp4', 'House Rips'
where not exists (select 1 from public.rips_ads where video_url = 'houserips/ads/test-advertisement.mp4');

create or replace function public.rips_staff_ads(p_user text, p_pass text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'video_url', a.video_url, 'created_by', a.created_by, 'created_at', a.created_at) order by a.created_at desc, a.id desc), '[]'::jsonb)
    into v from public.rips_ads a where not a.deleted;
  return jsonb_build_object('ok', true, 'ads', v);
end $$;

-- p_id null = add a new advertisement (needs p_url); otherwise rename it.
create or replace function public.rips_staff_ad_save(p_user text, p_pass text, p_id bigint, p_name text, p_url text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := left(btrim(coalesce(p_name, '')), 80); v_id bigint;
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if length(v_name) < 1 then return jsonb_build_object('ok', false, 'error', 'Give the advertisement a name.'); end if;
  if p_id is null then
    if coalesce(p_url, '') !~ '^https://[^[:space:]]+$' or length(p_url) > 500 then return jsonb_build_object('ok', false, 'error', 'The video did not upload. Try again.'); end if;
    insert into public.rips_ads (name, video_url, created_by) values (v_name, p_url, p_user) returning id into v_id;
  else
    update public.rips_ads set name = v_name where id = p_id and not deleted returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'That advertisement was not found.'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.rips_staff_ad_delete(p_user text, p_pass text, p_id bigint) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.staff_ok(p_user, p_pass) is distinct from true then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.rips_ads set deleted = true where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

do $$ declare f text; begin
  foreach f in array array['rips_staff_ads(text,text)','rips_staff_ad_save(text,text,bigint,text,text)','rips_staff_ad_delete(text,text,bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
