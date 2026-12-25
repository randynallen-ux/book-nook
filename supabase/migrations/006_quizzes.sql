-- Book climbs: trivia quizzes for each book, raced up the mountain against a rival.
--   start  = made when she starts a book (first chapters only)
--   half   = made when she taps "I'm halfway" (first half only)
--   summit = made when she finishes (whole book)
-- Marking a book Read makes whichever of the three are missing.
-- Only the database asks for quizzes. make-quiz researches a book once (quiz_notes), then
-- each quiz is written, then answered blind by a second pass; only questions both agree on stay.

create table public.quiz_notes (
  book_key text primary key,
  reader_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  authors text[] not null default '{}',
  work_key text,
  isbn13 text,
  year int,
  status text not null default 'pending' check (status in ('pending', 'working', 'ready', 'failed')),
  known text check (known in ('yes', 'partly', 'no')),
  notes text,
  attempts int not null default 0,
  error text,
  usage jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.quiz_notes enable row level security; -- no policies: full of spoilers, server only
create trigger quiz_notes_touch before update on public.quiz_notes
  for each row execute function public.touch_updated_at();

create table public.book_quizzes (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.profiles (id) on delete cascade,
  book_id uuid references public.books (id) on delete set null,
  book_key text not null,
  part text not null check (part in ('start', 'half', 'summit')),
  title text not null check (char_length(title) <= 500),
  status text not null default 'waiting'
    check (status in ('waiting', 'pending', 'working', 'ready', 'thin', 'failed', 'capped')),
  stage text not null default 'write' check (stage in ('write', 'check')),
  rival jsonb,
  questions jsonb,
  n int not null default 0,
  draft jsonb,
  attempts int not null default 0,
  error text,
  usage jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (reader_id, book_key, part)
);
create index book_quizzes_reader_idx on public.book_quizzes (reader_id, created_at desc);
create index book_quizzes_book_idx on public.book_quizzes (book_id);
alter table public.book_quizzes enable row level security;
create policy "reader and parent see quizzes" on public.book_quizzes
  for select to authenticated using (reader_id = (select auth.uid()) or (select public.is_parent()));
create trigger book_quizzes_touch before update on public.book_quizzes
  for each row execute function public.touch_updated_at();

-- Her results, and questions she marked as wrong (hidden from then on).
create table public.quiz_progress (
  reader_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  quiz_id uuid not null references public.book_quizzes (id) on delete cascade,
  plays int not null default 0 check (plays >= 0),
  wins int not null default 0 check (wins >= 0),
  best_slips int check (best_slips >= 0),
  won_at timestamptz,
  flagged int[] not null default '{}' check (cardinality(flagged) <= 60),
  updated_at timestamptz not null default now(),
  primary key (reader_id, quiz_id)
);
create index quiz_progress_quiz_idx on public.quiz_progress (quiz_id);
alter table public.quiz_progress enable row level security;
create policy "reader owns quiz progress" on public.quiz_progress
  for all to authenticated using (reader_id = (select auth.uid())) with check (reader_id = (select auth.uid()));
create policy "parent sees quiz progress" on public.quiz_progress
  for select to authenticated using ((select public.is_parent()));
create trigger quiz_progress_touch before update on public.quiz_progress
  for each row execute function public.touch_updated_at();

insert into private.config (key, value) values
  ('quiz_monthly_cap', '60'),
  ('quiz_function_url', 'https://upprtkmjtmhpcfbxpetx.supabase.co/functions/v1/make-quiz')
on conflict (key) do nothing;

create function public.get_quiz_config() returns json
language sql stable security definer set search_path = '' as $$
  select json_object_agg(key, value) from private.config where key = 'art_secret'
$$;
revoke execute on function public.get_quiz_config() from public, anon, authenticated;
grant execute on function public.get_quiz_config() to service_role;

-- ---------- asking the edge function ----------
create function private.request_quiz(p_body jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := (select value from private.config where key = 'quiz_function_url'),
    body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from private.config where key = 'coloring_gateway_jwt'),
      'x-art-secret', (select value from private.config where key = 'art_secret')),
    timeout_milliseconds := 10000
  );
end $$;
revoke all on function private.request_quiz(jsonb) from public, anon, authenticated;

-- Any row that becomes (or moves to the next stage while) 'pending' is sent to make-quiz.
create function public.quiz_notes_send() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then perform private.request_quiz(jsonb_build_object('notes', new.book_key)); end if;
  return new;
end $$;
revoke execute on function public.quiz_notes_send() from public, anon, authenticated;
create trigger quiz_notes_send_after after insert or update of status on public.quiz_notes
  for each row execute function public.quiz_notes_send();

create function public.book_quizzes_send() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then perform private.request_quiz(jsonb_build_object('quiz', new.id)); end if;
  return new;
end $$;
revoke execute on function public.book_quizzes_send() from public, anon, authenticated;
create trigger book_quizzes_send_after after insert or update of status on public.book_quizzes
  for each row execute function public.book_quizzes_send();

-- ---------- queueing ----------
create function private.quizzes_left(p_reader uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select value::int from private.config where key = 'quiz_monthly_cap'), 60)
    - (select count(*)::int from public.book_quizzes
       where reader_id = p_reader and status <> 'capped' and created_at >= date_trunc('month', now()))
$$;
revoke all on function private.quizzes_left(uuid) from public, anon, authenticated;

create function private.queue_quizzes(p_book uuid, p_parts text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  b public.books;
  v_key text;
  v_part text;
  v_notes text;
  v_left int;
begin
  select * into b from public.books where id = p_book;
  if not found then return; end if;
  v_key := coalesce(b.work_key, b.isbn13, lower(regexp_replace(b.title, '\s+', ' ', 'g')));

  -- Quizzes from an earlier time on her shelf come back.
  update public.book_quizzes set book_id = b.id
    where reader_id = b.reader_id and book_key = v_key and book_id is distinct from b.id;

  select array_agg(p) into p_parts from unnest(p_parts) p
    where not exists (select 1 from public.book_quizzes q
      where q.reader_id = b.reader_id and q.book_key = v_key and q.part = p);
  if p_parts is null then return; end if;

  v_left := private.quizzes_left(b.reader_id);
  if v_left > 0 then
    insert into public.quiz_notes (book_key, reader_id, title, authors, work_key, isbn13, year)
      values (v_key, b.reader_id, b.title, b.authors, b.work_key, b.isbn13, b.year)
      on conflict (book_key) do nothing;
    -- Locked, so the research can't finish between this check and the inserts below.
    select status into v_notes from public.quiz_notes where book_key = v_key for update;
    if v_notes = 'failed' then
      update public.quiz_notes set status = 'pending', attempts = 0, error = null where book_key = v_key;
    end if;
  end if;

  foreach v_part in array p_parts loop
    insert into public.book_quizzes (reader_id, book_id, book_key, part, title, status)
      values (b.reader_id, b.id, v_key, v_part, b.title,
        case when v_left <= 0 then 'capped' when v_notes = 'ready' then 'pending' else 'waiting' end)
      on conflict (reader_id, book_key, part) do nothing;
    v_left := v_left - 1;
  end loop;
end $$;
revoke all on function private.queue_quizzes(uuid, text[]) from public, anon, authenticated;

create function public.books_make_quizzes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.reading_status is not distinct from old.reading_status then return new; end if;
  -- A quiz problem must never stop her from updating a book.
  begin
    if new.reading_status = 'reading' then perform private.queue_quizzes(new.id, array['start']);
    elsif new.reading_status = 'read' then perform private.queue_quizzes(new.id, array['start', 'half', 'summit']);
    end if;
  exception when others then raise warning 'quizzes: %', sqlerrm;
  end;
  return new;
end $$;
revoke execute on function public.books_make_quizzes() from public, anon, authenticated;
create trigger books_quizzes_after after insert or update of reading_status on public.books
  for each row execute function public.books_make_quizzes();

-- She taps "I'm halfway".
create function public.request_half_quiz(p_book uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.books where id = p_book and reader_id = auth.uid()
      and reading_status in ('reading', 'read')) then raise exception 'not_allowed'; end if;
  perform private.queue_quizzes(p_book, array['half']);
end $$;
revoke execute on function public.request_half_quiz(uuid) from public, anon;
grant execute on function public.request_half_quiz(uuid) to authenticated;

-- Try again: a quiz that failed, was over the monthly limit, or (parent only) had too few sure questions.
create function public.retry_quiz(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.book_quizzes; v_notes text; v_parent boolean := public.is_parent();
begin
  select * into q from public.book_quizzes where id = p_id for update;
  if not found or not (v_parent or q.reader_id = auth.uid()) then raise exception 'not_allowed'; end if;
  if not (q.status in ('failed', 'capped') or (q.status = 'thin' and v_parent)) then raise exception 'not_retryable'; end if;
  if not v_parent and private.quizzes_left(q.reader_id) <= 0 then raise exception 'quiz_limit'; end if;

  insert into public.quiz_notes (book_key, reader_id, title, authors, work_key, isbn13, year)
    select q.book_key, q.reader_id, q.title, coalesce(b.authors, '{}'), b.work_key, b.isbn13, b.year
      from (select 1) one left join public.books b on b.id = q.book_id
    on conflict (book_key) do nothing;
  select status into v_notes from public.quiz_notes where book_key = q.book_key for update;
  if v_notes = 'failed' or (q.status = 'thin' and v_notes = 'ready') then
    update public.quiz_notes set status = 'pending', attempts = 0, error = null where book_key = q.book_key;
    v_notes := 'pending';
  end if;
  update public.book_quizzes set status = case when v_notes = 'ready' then 'pending' else 'waiting' end,
      stage = 'write', attempts = 0, error = null, draft = null,
      created_at = case when q.status = 'capped' then now() else created_at end
    where id = p_id;
end $$;
revoke execute on function public.retry_quiz(uuid) from public, anon;
grant execute on function public.retry_quiz(uuid) to authenticated;

-- Steps that were cut off (functions stop after 150 seconds) get another go, up to three in all.
create function private.sweep_quizzes() returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- (make-quiz counts an attempt when it starts one; a 'pending' row never got that far, so count it here)
  update public.quiz_notes set status = case when attempts < 3 then 'pending' else 'failed' end,
      attempts = attempts + (status = 'pending')::int, error = coalesce(error, 'timed out')
    where status in ('pending', 'working') and updated_at < now() - interval '4 minutes';
  update public.book_quizzes q set status = 'failed', error = 'research failed'
    from public.quiz_notes n where n.book_key = q.book_key and n.status = 'failed' and q.status = 'waiting';
  update public.book_quizzes q set status = 'pending'
    from public.quiz_notes n where n.book_key = q.book_key and n.status = 'ready' and q.status = 'waiting';
  update public.book_quizzes set status = case when attempts < 3 then 'pending' else 'failed' end,
      attempts = attempts + (status = 'pending')::int, error = coalesce(error, 'timed out')
    where status in ('pending', 'working') and updated_at < now() - interval '4 minutes';
end $$;
revoke all on function private.sweep_quizzes() from public, anon, authenticated;
select cron.schedule('quiz-sweep', '*/3 * * * *', $$select private.sweep_quizzes()$$);

alter publication supabase_realtime add table public.book_quizzes;
