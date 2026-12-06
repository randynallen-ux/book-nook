-- Fun & engagement: welcome screen, series "up next", trope tags, reading goal,
-- favorite quotes, year-in-books recap, and Dad's secret surprises.

-- ---------- profiles: goal, welcome ----------
alter table public.profiles
  add column reading_goal int check (reading_goal between 1 and 365),
  add column welcome_seen_at timestamptz,
  add column welcome_note text check (char_length(welcome_note) <= 1000);

create function public.set_reading_goal(p_goal int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() <> 'reader' then raise exception 'not_allowed'; end if;
  if p_goal is not null and (p_goal < 1 or p_goal > 365) then raise exception 'bad_goal'; end if;
  update public.profiles set reading_goal = p_goal where id = auth.uid();
end $$;

create function public.mark_welcome_seen() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() <> 'reader' then raise exception 'not_allowed'; end if;
  update public.profiles set welcome_seen_at = coalesce(welcome_seen_at, now()) where id = auth.uid();
end $$;

-- The parent writes the welcome note (it's stored on the parent's own profile) and can
-- reset the reader's welcome so it shows again.
create function public.set_welcome_note(p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  update public.profiles set welcome_note = nullif(trim(p_note), '') where id = auth.uid();
end $$;

create function public.reset_welcome() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  update public.profiles set welcome_seen_at = null where role = 'reader';
end $$;

-- ---------- series (filled in by make-art from Claude) ----------
alter table public.books
  add column series_name text check (char_length(series_name) <= 200),
  add column series_no numeric(5, 1),
  add column next_title text check (char_length(next_title) <= 300),
  add column next_author text check (char_length(next_author) <= 200);
alter table public.book_art
  add column series_name text,
  add column series_no numeric(5, 1),
  add column next_title text,
  add column next_author text;

-- Re-attaching saved art also brings back its series info.
create or replace function public.books_make_art() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_milestone text;
  v_key text;
  v_cap int;
  v_used int;
  v_status text := 'pending';
  v_id uuid;
  v_old public.book_art;
begin
  if new.reading_status = 'reading' then v_milestone := 'start';
  elsif new.reading_status = 'read' then v_milestone := 'finish';
  else return new; end if;
  if tg_op = 'UPDATE' and new.reading_status is not distinct from old.reading_status then return new; end if;

  v_key := coalesce(new.work_key, new.isbn13, lower(regexp_replace(new.title, '\s+', ' ', 'g')));

  update public.book_art set book_id = new.id
    where reader_id = new.reader_id and book_key = v_key and milestone = v_milestone
    returning * into v_old;
  if found then
    if v_old.next_title is not null or v_old.series_name is not null then
      update public.books set series_name = coalesce(series_name, v_old.series_name),
        series_no = coalesce(series_no, v_old.series_no),
        next_title = coalesce(next_title, v_old.next_title), next_author = coalesce(next_author, v_old.next_author)
      where id = new.id;
    end if;
    return new;
  end if;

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

-- ---------- trope tags (private, on her notes) ----------
alter table public.book_notes
  add column tags text[] not null default '{}'
    check (cardinality(tags) <= 15 and char_length(array_to_string(tags, '|')) <= 600);

-- ---------- favorite quotes (private) ----------
create table public.book_quotes (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books (id) on delete cascade,
  reader_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 800),
  page int check (page between 1 and 5000),
  created_at timestamptz not null default now()
);
create index book_quotes_reader_idx on public.book_quotes (reader_id, created_at desc);
create index book_quotes_book_idx on public.book_quotes (book_id);
alter table public.book_quotes enable row level security;
create policy "reader owns quotes" on public.book_quotes
  for all to authenticated
  using (reader_id = (select auth.uid()))
  with check (reader_id = (select auth.uid())
    and exists (select 1 from public.books b where b.id = book_id and b.reader_id = (select auth.uid())));

-- ---------- year in books (written once per year by the year-recap function) ----------
create table public.year_recaps (
  reader_id uuid not null references public.profiles (id) on delete cascade,
  year int not null check (year between 2020 and 2100),
  headline text,
  summary text not null,
  stats jsonb not null default '{}',
  created_at timestamptz not null default now(),
  primary key (reader_id, year)
);
alter table public.year_recaps enable row level security;
create policy "reader sees own recaps" on public.year_recaps
  for select to authenticated using (reader_id = (select auth.uid()));

-- ---------- Dad's secret surprises (parent only; the reader can never read these) ----------
create table public.surprises (
  id uuid primary key default gen_random_uuid(),
  book_id uuid references public.books (id) on delete set null,
  title text not null check (char_length(title) <= 500),
  authors text[] not null default '{}',
  cover_url text,
  format text check (format in ('hardcover', 'paperback')),
  occasion text check (char_length(occasion) <= 100),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  given_at timestamptz
);
create unique index surprises_open_book on public.surprises (book_id) where given_at is null;
alter table public.surprises enable row level security;
create policy "parent manages surprises" on public.surprises
  for all to authenticated using ((select public.is_parent())) with check ((select public.is_parent()));

-- Giving a surprise puts the book on her shelf.
create function public.give_surprise(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.surprises;
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  update public.surprises set given_at = now() where id = p_id and given_at is null returning * into s;
  if not found then raise exception 'not_found'; end if;
  if s.book_id is not null then
    update public.books set shelf = 'own', format = coalesce(s.format, format) where id = s.book_id;
  end if;
end $$;

-- ---------- grants ----------
revoke execute on function public.set_reading_goal(int), public.mark_welcome_seen(), public.set_welcome_note(text),
  public.reset_welcome(), public.give_surprise(uuid) from public, anon;
grant execute on function public.set_reading_goal(int), public.mark_welcome_seen(), public.set_welcome_note(text),
  public.reset_welcome(), public.give_surprise(uuid) to authenticated;

alter publication supabase_realtime add table public.book_quotes;

-- Reckless (Cici's favorite) art was made before series tracking: fill it in.
update public.book_art set series_name = 'Powerless', series_no = 2, next_title = 'Fearless', next_author = 'Lauren Roberts'
  where book_key = '/works/OL37855093W';
