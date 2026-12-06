-- Book Nook schema: invite-only logins, books, private notes, requests, push.

-- ---------- invite list & profiles ----------
create table public.allowed_members (
  email text primary key check (email = lower(email)),
  role text not null check (role in ('parent', 'reader')),
  display_name text not null
);
alter table public.allowed_members enable row level security; -- no policies: not readable via the API

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('parent', 'reader')),
  display_name text not null,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- Sign-ups are blocked unless the email is on the invite list.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.allowed_members;
begin
  select * into m from public.allowed_members where email = lower(new.email);
  if not found then
    raise exception 'not_invited';
  end if;
  insert into public.profiles (id, role, display_name) values (new.id, m.role, m.display_name);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;
create function public.is_parent() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'parent', false)
$$;
create function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() is not null
$$;

create policy "members see family profiles" on public.profiles
  for select to authenticated using ((select public.is_member()));

-- ---------- books ----------
create table public.books (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  work_key text,
  isbn13 text check (isbn13 ~ '^97[89][0-9]{10}$'),
  title text not null check (char_length(title) <= 500),
  authors text[] not null default '{}',
  cover_url text,
  year int,
  pages int,
  format text check (format in ('hardcover', 'paperback')),
  shelf text not null default 'want' check (shelf in ('own', 'want', 'borrowed')),
  reading_status text not null default 'none' check (reading_status in ('none', 'reading', 'read', 'dnf')),
  started_at date,
  finished_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index books_reader_idx on public.books (reader_id);
create unique index books_reader_work on public.books (reader_id, work_key) where work_key is not null;
create unique index books_reader_isbn on public.books (reader_id, isbn13) where work_key is null and isbn13 is not null;
alter table public.books enable row level security;

create policy "reader and parent see books" on public.books
  for select to authenticated using (reader_id = (select auth.uid()) or (select public.is_parent()));
create policy "reader adds own books" on public.books
  for insert to authenticated with check (reader_id = (select auth.uid()) and (select public.my_role()) = 'reader');
create policy "reader edits own books" on public.books
  for update to authenticated using (reader_id = (select auth.uid())) with check (reader_id = (select auth.uid()));
create policy "reader removes own books" on public.books
  for delete to authenticated using (reader_id = (select auth.uid()));

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger books_touch before update on public.books
  for each row execute function public.touch_updated_at();

-- ---------- private notes (reader only, never visible to parent) ----------
create table public.book_notes (
  book_id uuid primary key references public.books (id) on delete cascade,
  reader_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  rating smallint check (rating between 1 and 5),
  favorite boolean not null default false,
  note text check (char_length(note) <= 2000),
  updated_at timestamptz not null default now()
);
alter table public.book_notes enable row level security;
create policy "reader owns notes" on public.book_notes
  for all to authenticated
  using (reader_id = (select auth.uid()))
  with check (reader_id = (select auth.uid())
    and exists (select 1 from public.books b where b.id = book_id and b.reader_id = (select auth.uid())));
create trigger notes_touch before update on public.book_notes
  for each row execute function public.touch_updated_at();

-- ---------- requests ----------
create table public.requests (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  book_id uuid not null references public.books (id) on delete cascade,
  format_pref text not null check (format_pref in ('hardcover', 'paperback', 'either')),
  isbn13 text check (isbn13 ~ '^97[89][0-9]{10}$'),
  note text check (char_length(note) <= 500),
  urgency smallint not null default 1 check (urgency between 1 and 3),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'not_now', 'talk', 'ordered', 'arrived', 'cancelled')),
  parent_note text check (char_length(parent_note) <= 500),
  price numeric(8, 2) check (price >= 0),
  eta date,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  ordered_at timestamptz,
  arrived_at timestamptz,
  updated_at timestamptz not null default now()
);
create index requests_reader_idx on public.requests (reader_id);
create index requests_book_idx on public.requests (book_id);
create unique index one_open_request_per_book on public.requests (book_id)
  where status in ('pending', 'approved', 'ordered', 'talk', 'not_now');
alter table public.requests enable row level security;

create policy "reader and parent see requests" on public.requests
  for select to authenticated using (reader_id = (select auth.uid()) or (select public.is_parent()));
create policy "reader asks for own books" on public.requests
  for insert to authenticated with check (
    reader_id = (select auth.uid()) and (select public.my_role()) = 'reader'
    and exists (select 1 from public.books b where b.id = book_id and b.reader_id = (select auth.uid())));
create policy "reader and parent update requests" on public.requests
  for update to authenticated
  using (reader_id = (select auth.uid()) or (select public.is_parent()))
  with check (reader_id = (select auth.uid()) or (select public.is_parent()));

-- New asks always start clean.
create function public.requests_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.status := 'pending';
  new.parent_note := null; new.price := null; new.eta := null;
  new.decided_at := null; new.ordered_at := null; new.arrived_at := null;
  new.created_at := now(); new.updated_at := now();
  return new;
end $$;
create trigger requests_insert_guard before insert on public.requests
  for each row execute function public.requests_before_insert();

-- Who may move a request to which status, and which fields each side may edit.
create function public.requests_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r text := public.my_role();
begin
  if new.reader_id <> old.reader_id or new.book_id <> old.book_id or new.created_at <> old.created_at then
    raise exception 'request_immutable';
  end if;

  if r = 'reader' then
    if new.parent_note is distinct from old.parent_note or new.price is distinct from old.price
       or new.eta is distinct from old.eta then
      raise exception 'not_allowed';
    end if;
    if new.status <> old.status and not (
         (old.status in ('pending', 'not_now', 'talk', 'approved') and new.status = 'cancelled')
      or (old.status in ('not_now', 'talk') and new.status = 'pending')
      or (old.status in ('approved', 'ordered') and new.status = 'arrived')) then
      raise exception 'not_allowed';
    end if;
    if old.status not in ('pending', 'not_now', 'talk') and (new.format_pref <> old.format_pref
       or new.note is distinct from old.note or new.urgency <> old.urgency or new.isbn13 is distinct from old.isbn13) then
      raise exception 'request_locked';
    end if;
  elsif r = 'parent' then
    if new.format_pref <> old.format_pref or new.note is distinct from old.note or new.urgency <> old.urgency then
      raise exception 'not_allowed';
    end if;
    if new.status <> old.status and not (
         (old.status in ('pending', 'not_now', 'talk') and new.status in ('approved', 'declined', 'not_now', 'talk'))
      or (old.status = 'approved' and new.status in ('ordered', 'declined', 'not_now', 'talk'))
      or (old.status = 'ordered' and new.status in ('approved', 'arrived'))) then
      raise exception 'not_allowed';
    end if;
  else
    raise exception 'not_allowed';
  end if;

  if new.status <> old.status then
    if new.status in ('approved', 'declined', 'not_now', 'talk') then new.decided_at := now(); end if;
    if new.status = 'ordered' then new.ordered_at := now(); end if;
    if new.status = 'arrived' then new.arrived_at := now(); end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger requests_update_guard before update on public.requests
  for each row execute function public.requests_before_update();

-- When a book arrives it moves onto her shelf in the format she asked for.
create function public.requests_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'arrived' and old.status <> 'arrived' then
    update public.books b set
      shelf = 'own',
      format = case when new.format_pref in ('hardcover', 'paperback') then new.format_pref else b.format end,
      isbn13 = coalesce(new.isbn13, b.isbn13)
    where b.id = new.book_id;
  end if;
  return new;
end $$;
create trigger requests_arrived after update on public.requests
  for each row execute function public.requests_after_update();

-- ---------- push notifications ----------
create table public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "own push subscriptions" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "remove own push subscriptions" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

-- Saves this device for the signed-in person (takes it over if someone else used this phone before).
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member() then raise exception 'not_allowed'; end if;
  if p_endpoint !~ '^https://' or char_length(p_endpoint) > 1000 then raise exception 'bad_endpoint'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
end $$;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- VAPID keys live outside the API-exposed schema; only the server (service role) can read them.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table private.config (key text primary key, value text not null);

create function public.get_push_config() returns json
language sql stable security definer set search_path = '' as $$
  select json_object_agg(key, value) from private.config where key in ('vapid_public', 'vapid_private', 'vapid_subject')
$$;
revoke execute on function public.get_push_config() from public, anon, authenticated;
grant execute on function public.get_push_config() to service_role;

-- Helper functions are internal.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------- live updates ----------
alter publication supabase_realtime add table public.requests, public.books;

-- ---------- lock-down (from the security advisor) ----------
revoke execute on function public.requests_after_update(), public.requests_before_insert(), public.requests_before_update(), public.touch_updated_at() from public, anon, authenticated;
revoke execute on function public.is_member(), public.is_parent(), public.my_role() from public, anon;
grant execute on function public.is_member(), public.is_parent(), public.my_role() to authenticated;

-- VAPID keys are inserted by hand into private.config (vapid_public, vapid_private, vapid_subject);
-- the private key is never committed.
