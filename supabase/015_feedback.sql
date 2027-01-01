-- Feedback from inside the app. Run once in SQL Editor after 014_terms_acceptance.sql.
-- Only adds objects; changes no stored data.
--
-- Nobody reads or writes these tables directly: row level security is on without any policy, and the
-- API roles have no rights on them. People send through `send_feedback`; everything else first checks
-- on the server that the caller is in `product_owners`. Nothing in the app can add anyone there:
-- see "Feedback" in docs/SELF_HOSTING.md.
--
-- Everything a person sent goes with their account, the screenshots included.
begin;

create table public.product_owners (
  auth_id uuid primary key references auth.users on delete cascade,
  added_at timestamptz not null default now()
);

create table public.feedback (
  -- Made on the device: sending again after a lost answer doesn't create a second one.
  id uuid primary key,
  -- Short name for people: «№ 12».
  number bigint generated always as identity unique,
  author_id text not null references public.profiles on delete cascade,
  category text not null check (category in ('bug', 'idea', 'impression')),
  text text not null check (length(text) <= 4000 and text ~ '\S'),
  app_version text not null check (length(app_version) <= 40),
  device text not null check (device in ('phone', 'tablet', 'desktop')),
  -- «Safari 18, iOS»: no full user agent.
  browser text not null check (length(browser) <= 60),
  created_at timestamptz not null default now(),
  -- From here on, only for the product owner.
  status text not null default 'new' check (status in ('new', 'review', 'planned', 'in_progress', 'fixed', 'declined')),
  -- 0 is not set, 3 is high.
  priority smallint not null default 0 check (priority between 0 and 3),
  note text not null default '' check (length(note) <= 4000),
  duplicate_of uuid references public.feedback on delete set null check (duplicate_of <> id)
);
create index feedback_by_author on public.feedback (author_id, created_at);
create index feedback_duplicates on public.feedback (duplicate_of) where duplicate_of is not null;

-- Apart from the text, so that lists never read the pictures.
create table public.feedback_screenshots (
  feedback_id uuid primary key references public.feedback on delete cascade,
  -- JPEG only: the app redraws whatever was chosen, which also drops the place and camera from the file.
  image bytea not null check (octet_length(image) <= 524288 and substring(image from 1 for 3) = '\xffd8ff'::bytea)
);

alter table public.product_owners enable row level security;
alter table public.feedback enable row level security;
alter table public.feedback_screenshots enable row level security;
revoke all on table public.product_owners, public.feedback, public.feedback_screenshots from public, anon, authenticated;

create function public.is_product_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from product_owners where auth_id = auth.uid())
$$;

-- What the app shows: the form for everyone, the page with the answers for the owner.
create function public.feedback_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_product_owner()
    then jsonb_build_object('owner', true, 'new', (select count(*) from feedback where status = 'new'))
    else jsonb_build_object('owner', false, 'new', 0)
  end
$$;

-- `p_screenshot` is a JPEG in base64, or null. Returns false when the text was saved without it, for lack of room.
create function public.send_feedback(
  p_id uuid, p_category text, p_text text, p_app_version text, p_device text, p_browser text, p_screenshot text default null
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me text;
begin
  -- One at a time per person: requests sent together can't all pass the limits below.
  select id into v_me from profiles where auth_id = auth.uid() for no key update;
  if v_me is null then
    raise exception 'not signed in';
  end if;
  if exists (select 1 from feedback where id = p_id and author_id = v_me) then
    return p_screenshot is null or exists (select 1 from feedback_screenshots where feedback_id = p_id);
  end if;
  if (select count(*) from feedback where author_id = v_me and created_at > now() - interval '1 hour') >= 5
    or (select count(*) from feedback where author_id = v_me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'too often';
  end if;
  insert into feedback (id, author_id, category, text, app_version, device, browser)
  values (p_id, v_me, p_category, p_text, p_app_version, p_device, p_browser);
  if p_screenshot is not null then
    -- Before decoding: base64 is a third longer than the picture.
    if length(p_screenshot) > 700000 then
      raise exception 'screenshot too large';
    end if;
    -- Tasks share this database, which may be small: 50 MB of pictures altogether, 10 pictures per person.
    if (select coalesce(sum(octet_length(image)), 0) from feedback_screenshots) > 50 * 1024 * 1024
      or (select count(*) from feedback_screenshots s join feedback f on f.id = s.feedback_id where f.author_id = v_me) >= 10 then
      return false;
    end if;
    insert into feedback_screenshots values (p_id, decode(p_screenshot, 'base64'));
  end if;
  return true;
end
$$;

-- Newest first; the next page starts before the last number of this one.
create function public.list_feedback(
  p_category text default null, p_status text default null, p_before bigint default null, p_limit int default 100
) returns table (
  id uuid, number bigint, category text, text text, app_version text, device text, browser text, created_at timestamptz,
  author_id text, author_name text, author_email text, has_screenshot boolean,
  status text, priority smallint, note text, duplicate_of bigint, duplicates bigint
)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_product_owner() then
    raise exception 'not allowed';
  end if;
  return query
    select f.id, f.number, f.category, f.text, f.app_version, f.device, f.browser, f.created_at,
      f.author_id, p.name, u.email::text,
      exists (select 1 from feedback_screenshots s where s.feedback_id = f.id),
      f.status, f.priority, f.note,
      (select o.number from feedback o where o.id = f.duplicate_of),
      (select count(*) from feedback d where d.duplicate_of = f.id)
    from feedback f join profiles p on p.id = f.author_id left join auth.users u on u.id = p.auth_id
    where (p_category is null or f.category = p_category)
      and (p_status is null or f.status = p_status)
      and (p_before is null or f.number < p_before)
    order by f.number desc
    limit least(greatest(p_limit, 1), 200);
end
$$;

create function public.feedback_screenshot(p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_product_owner() then
    raise exception 'not allowed';
  end if;
  return (select translate(encode(image, 'base64'), E'\n', '') from feedback_screenshots where feedback_id = p_id);
end
$$;

-- `p_duplicate_of` is the number of the original, or null. Repeats always point at the first one, never
-- at another repeat.
create function public.update_feedback(p_id uuid, p_status text, p_priority int, p_note text, p_duplicate_of bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_original uuid;
begin
  if not is_product_owner() then
    raise exception 'not allowed';
  end if;
  if p_duplicate_of is not null then
    select coalesce(duplicate_of, id) into v_original from feedback where number = p_duplicate_of;
    if v_original is null or v_original = p_id then
      raise exception 'bad original';
    end if;
    update feedback set duplicate_of = v_original where duplicate_of = p_id;
  end if;
  update feedback set status = p_status, priority = p_priority, note = p_note, duplicate_of = v_original where id = p_id;
end
$$;

create function public.delete_feedback(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_product_owner() then
    raise exception 'not allowed';
  end if;
  delete from feedback where id = p_id;
end
$$;

revoke execute on function public.is_product_owner() from public, anon, authenticated;
revoke execute on function public.feedback_access() from public, anon;
revoke execute on function public.send_feedback(uuid, text, text, text, text, text, text) from public, anon;
revoke execute on function public.list_feedback(text, text, bigint, int) from public, anon;
revoke execute on function public.feedback_screenshot(uuid) from public, anon;
revoke execute on function public.update_feedback(uuid, text, int, text, bigint) from public, anon;
revoke execute on function public.delete_feedback(uuid) from public, anon;
grant execute on function public.feedback_access() to authenticated;
grant execute on function public.send_feedback(uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.list_feedback(text, text, bigint, int) to authenticated;
grant execute on function public.feedback_screenshot(uuid) to authenticated;
grant execute on function public.update_feedback(uuid, text, int, text, bigint) to authenticated;
grant execute on function public.delete_feedback(uuid) to authenticated;

commit;
