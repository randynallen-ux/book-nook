-- Color by number. Three kinds of page:
--   * the Powerless starter pack: static files in the app (coloring/pack), no rows here;
--   * a page for each book picture (made after the book_art row is ready);
--   * a new page every day (pg_cron), starting on coloring_daily_from.
-- Only the database asks for pages (like book art), never the app. Claude writes the scene,
-- Recraft draws it as flat vector art, and make-coloring stores the SVG in the private
-- "coloring" bucket. The phone cuts the picture into shapes the first time it opens and
-- saves that map once (save_coloring_map), so every device shows the same shapes.

create table public.coloring_pages (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.profiles (id) on delete cascade,
  source text not null check (source in ('book', 'daily')),
  art_id uuid references public.book_art (id) on delete set null,
  book_key text,
  milestone text check (milestone in ('start', 'finish')),
  day date,
  status text not null default 'pending' check (status in ('pending', 'working', 'ready', 'failed', 'capped')),
  title text not null check (char_length(title) <= 300),
  caption text,
  prompt text,
  storage_path text,
  error text,
  attempts int not null default 0,
  map_png text check (char_length(map_png) <= 1500000),
  map_meta jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (reader_id, book_key, milestone),
  unique (reader_id, day)
);
create index coloring_pages_reader_idx on public.coloring_pages (reader_id, created_at desc);
alter table public.coloring_pages enable row level security;
create policy "reader and parent see coloring pages" on public.coloring_pages
  for select to authenticated using (reader_id = (select auth.uid()) or (select public.is_parent()));
create trigger coloring_pages_touch before update on public.coloring_pages
  for each row execute function public.touch_updated_at();

-- Her progress on any page (pack pages use keys like 'pack:chest', others the page id).
create table public.coloring_progress (
  reader_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  page_key text not null check (char_length(page_key) <= 80),
  filled text not null default '' check (char_length(filled) <= 20000),
  done int not null default 0,
  total int not null default 0,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (reader_id, page_key)
);
alter table public.coloring_progress enable row level security;
create policy "reader owns coloring progress" on public.coloring_progress
  for all to authenticated using (reader_id = (select auth.uid())) with check (reader_id = (select auth.uid()));
create policy "parent sees coloring progress" on public.coloring_progress
  for select to authenticated using ((select public.is_parent()));
create trigger coloring_progress_touch before update on public.coloring_progress
  for each row execute function public.touch_updated_at();

-- The phone saves the shape map for a page once.
create function public.save_coloring_map(p_id uuid, p_png text, p_meta jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_png is null or char_length(p_png) > 1500000 or jsonb_typeof(p_meta) <> 'object'
     or pg_column_size(p_meta) > 400000 then raise exception 'bad_map'; end if;
  update public.coloring_pages set map_png = p_png, map_meta = p_meta
    where id = p_id and reader_id = auth.uid() and status = 'ready' and map_png is null;
end $$;
revoke execute on function public.save_coloring_map(uuid, text, jsonb) from public, anon;
grant execute on function public.save_coloring_map(uuid, text, jsonb) to authenticated;

insert into private.config (key, value) values
  ('coloring_monthly_cap', '60'),
  ('coloring_daily_from', '2026-12-25'),
  ('coloring_function_url', 'https://upprtkmjtmhpcfbxpetx.supabase.co/functions/v1/make-coloring')
on conflict (key) do nothing;

create function public.get_coloring_config() returns json
language sql stable security definer set search_path = '' as $$
  select json_object_agg(key, value) from private.config where key like 'coloring_%' or key = 'art_secret'
$$;
revoke execute on function public.get_coloring_config() from public, anon, authenticated;
grant execute on function public.get_coloring_config() to service_role;

create function private.request_coloring(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := (select value from private.config where key = 'coloring_function_url'),
    body := jsonb_build_object('page_id', p_id),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-art-secret', (select value from private.config where key = 'art_secret')),
    timeout_milliseconds := 10000
  );
end $$;
revoke all on function private.request_coloring(uuid) from public, anon, authenticated;

-- Insert a page row (respecting the monthly cap) and ask for it.
create function private.queue_coloring(p_reader uuid, p_source text, p_title text,
  p_art uuid, p_key text, p_milestone text, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cap int := coalesce((select value::int from private.config where key = 'coloring_monthly_cap'), 60);
  v_used int;
  v_status text := 'pending';
  v_id uuid;
begin
  select count(*) into v_used from public.coloring_pages
    where reader_id = p_reader and status <> 'capped' and created_at >= date_trunc('month', now());
  if v_used >= v_cap then v_status := 'capped'; end if;
  insert into public.coloring_pages (reader_id, source, title, art_id, book_key, milestone, day, status)
    values (p_reader, p_source, p_title, p_art, p_key, p_milestone, p_day, v_status)
    on conflict do nothing
    returning id into v_id;
  if v_id is not null and v_status = 'pending' then perform private.request_coloring(v_id); end if;
end $$;
revoke all on function private.queue_coloring(uuid, text, text, uuid, text, text, date) from public, anon, authenticated;

-- A book picture that is ready (and on her shelf) gets a coloring page of its scene.
create function public.book_art_make_coloring() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'ready' and new.book_id is not null
     and (tg_op = 'INSERT' or old.status is distinct from 'ready' or old.book_id is null) then
    perform private.queue_coloring(new.reader_id, 'book', new.title, new.id, new.book_key, new.milestone, null);
  end if;
  return new;
end $$;
revoke execute on function public.book_art_make_coloring() from public, anon, authenticated;
create trigger book_art_coloring_after after insert or update of status, book_id on public.book_art
  for each row execute function public.book_art_make_coloring();

-- The daily page (called by pg_cron each morning).
create function private.daily_coloring() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_from date := coalesce((select value::date from private.config where key = 'coloring_daily_from'), '2026-12-25');
  r record;
begin
  if v_today < v_from then return; end if;
  for r in select id from public.profiles where role = 'reader' loop
    perform private.queue_coloring(r.id, 'daily', 'Today''s page', null, null, null, v_today);
  end loop;
end $$;
revoke all on function private.daily_coloring() from public, anon, authenticated;

-- The parent can retry a page that failed or hit the limit.
create function public.retry_coloring(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  update public.coloring_pages set status = 'pending', error = null
    where id = p_id
      and (status in ('failed', 'capped') or (status in ('pending', 'working') and updated_at < now() - interval '10 minutes'));
  if not found then raise exception 'not_retryable'; end if;
  perform private.request_coloring(p_id);
end $$;
revoke execute on function public.retry_coloring(uuid) from public, anon;
grant execute on function public.retry_coloring(uuid) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('coloring', 'coloring', false, 10485760, array['image/svg+xml'])
  on conflict (id) do nothing;
create policy "family views coloring pages" on storage.objects
  for select to authenticated
  using (bucket_id = 'coloring' and (
    (storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_parent())
  ));

-- Each morning at 09:00 UTC (4am Eastern).
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('daily-coloring-page', '0 9 * * *', $$select private.daily_coloring()$$);

-- (applied as 005b_coloring_request_jwt) make-coloring keeps the gateway's JWT check on: the
-- database sends the project's public (anon) key as the bearer token, and the shared secret
-- still decides who may draw.
insert into private.config (key, value) values
  ('coloring_gateway_jwt', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVwcHJ0a21qdG1ocGNmYnhwZXR4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MjQzMzcsImV4cCI6MjExMjEwMDMzN30.NH0AchBAxnl_sXDjOMjaXWUDSbAVyecMjvqutyEjezk')
on conflict (key) do update set value = excluded.value;

create or replace function private.request_coloring(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := (select value from private.config where key = 'coloring_function_url'),
    body := jsonb_build_object('page_id', p_id),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from private.config where key = 'coloring_gateway_jwt'),
      'x-art-secret', (select value from private.config where key = 'art_secret')),
    timeout_milliseconds := 10000
  );
end $$;
revoke all on function private.request_coloring(uuid) from public, anon, authenticated;
