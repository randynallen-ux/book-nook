-- Book art: one picture when the reader starts a book and one when she finishes it.
-- Only the database makes art (a trigger on books), never the app, so it can't be
-- generated on demand. Claude writes the picture prompt, Recraft paints it, and the
-- make-art edge function stores it in the private "book-art" bucket.

create extension if not exists pg_net;

create table public.book_art (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.profiles (id) on delete cascade,
  -- Kept when the book is deleted, and re-attached if it is added again, so
  -- deleting and re-adding a book never makes new art.
  book_id uuid references public.books (id) on delete set null,
  book_key text not null,
  milestone text not null check (milestone in ('start', 'finish')),
  status text not null default 'pending' check (status in ('pending', 'working', 'ready', 'failed', 'capped')),
  title text not null,
  caption text,
  prompt text,
  storage_path text,
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (reader_id, book_key, milestone)
);
create index book_art_book_idx on public.book_art (book_id);
create index book_art_reader_created_idx on public.book_art (reader_id, created_at desc);
alter table public.book_art enable row level security;

-- Read-only for people: the reader sees hers, the parent sees all. No insert/update/delete policies.
create policy "reader and parent see art" on public.book_art
  for select to authenticated using (reader_id = (select auth.uid()) or (select public.is_parent()));

create trigger book_art_touch before update on public.book_art
  for each row execute function public.touch_updated_at();

-- Settings: a shared secret the trigger sends to make-art, and a monthly limit.
insert into private.config (key, value) values
  ('art_secret', encode(extensions.gen_random_bytes(24), 'hex')),
  ('art_monthly_cap', '30'),
  ('art_function_url', 'https://upprtkmjtmhpcfbxpetx.supabase.co/functions/v1/make-art')
on conflict (key) do nothing;

create function public.get_art_config() returns json
language sql stable security definer set search_path = '' as $$
  select json_object_agg(key, value) from private.config where key like 'art_%'
$$;
revoke execute on function public.get_art_config() from public, anon, authenticated;
grant execute on function public.get_art_config() to service_role;

-- Ask make-art to paint one row (fire and forget; pg_net sends it after commit).
create function private.request_art(p_art_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text := (select value from private.config where key = 'art_function_url');
  v_secret text := (select value from private.config where key = 'art_secret');
begin
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('art_id', p_art_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-art-secret', v_secret),
    timeout_milliseconds := 10000
  );
end $$;
revoke all on function private.request_art(uuid) from public, anon, authenticated;

-- When a book moves to "reading" (start) or "read" (finish), queue its picture.
create function public.books_make_art() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_milestone text;
  v_key text;
  v_cap int;
  v_used int;
  v_status text := 'pending';
  v_id uuid;
begin
  if new.reading_status = 'reading' then v_milestone := 'start';
  elsif new.reading_status = 'read' then v_milestone := 'finish';
  else return new; end if;
  if tg_op = 'UPDATE' and new.reading_status is not distinct from old.reading_status then return new; end if;

  v_key := coalesce(new.work_key, new.isbn13, lower(regexp_replace(new.title, '\s+', ' ', 'g')));

  -- Already have art for this book and milestone? Just re-attach it.
  update public.book_art set book_id = new.id
    where reader_id = new.reader_id and book_key = v_key and milestone = v_milestone;
  if found then return new; end if;

  v_cap := coalesce((select value::int from private.config where key = 'art_monthly_cap'), 30);
  select count(*) into v_used from public.book_art
    where reader_id = new.reader_id and status <> 'capped'
      and created_at >= date_trunc('month', now());
  if v_used >= v_cap then v_status := 'capped'; end if;

  insert into public.book_art (reader_id, book_id, book_key, milestone, status, title)
    values (new.reader_id, new.id, v_key, v_milestone, v_status, new.title)
    on conflict (reader_id, book_key, milestone) do nothing
    returning id into v_id;

  if v_id is not null and v_status = 'pending' then
    perform private.request_art(v_id);
  end if;
  return new;
end $$;
revoke execute on function public.books_make_art() from public, anon, authenticated;

create trigger books_art_after after insert or update of reading_status on public.books
  for each row execute function public.books_make_art();

-- The parent can retry a picture that failed (or was over the limit). The reader can't.
create function public.retry_art(p_art_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  update public.book_art set status = 'pending', error = null
    where id = p_art_id and status in ('failed', 'capped');
  if not found then raise exception 'not_retryable'; end if;
  perform private.request_art(p_art_id);
end $$;
revoke execute on function public.retry_art(uuid) from public, anon;
grant execute on function public.retry_art(uuid) to authenticated;

-- Private bucket; members view pictures through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('book-art', 'book-art', false, 10485760, array['image/webp', 'image/png', 'image/jpeg'])
  on conflict (id) do nothing;

create policy "family views book art" on storage.objects
  for select to authenticated
  using (bucket_id = 'book-art' and (
    (storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_parent())
  ));

alter publication supabase_realtime add table public.book_art;

-- (applied as book_art_retry_stuck) Retry also frees a picture stuck for 10+ minutes.
create or replace function public.retry_art(p_art_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  update public.book_art set status = 'pending', error = null
    where id = p_art_id
      and (status in ('failed', 'capped') or (status in ('pending', 'working') and updated_at < now() - interval '10 minutes'));
  if not found then raise exception 'not_retryable'; end if;
  perform private.request_art(p_art_id);
end $$;
revoke execute on function public.retry_art(uuid) from public, anon;
grant execute on function public.retry_art(uuid) to authenticated;
