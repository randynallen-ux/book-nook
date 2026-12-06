-- Christmas opening: the book-money purse and the rune-lock puzzle.
-- Both live on the parent's profile (the reader can read it, only the parent writes it).
-- Money spent = prices of asks marked ordered (or arrived) since purse_start.

alter table public.profiles
  add column purse_total numeric(8, 2) check (purse_total >= 0 and purse_total <= 100000),
  add column purse_start timestamptz,
  add column puzzle_word text check (puzzle_word ~ '^[A-Z]{3,8}$'),
  add column puzzle_riddle text check (char_length(puzzle_riddle) <= 400);

-- Set the purse. p_restart = true starts counting spending again from now.
create function public.set_purse(p_total numeric, p_restart boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  if p_total is not null and (p_total < 0 or p_total > 100000) then raise exception 'bad_amount'; end if;
  update public.profiles
     set purse_total = p_total,
         purse_start = case when p_total is null then null
                            when p_restart or purse_start is null then now()
                            else purse_start end
   where id = auth.uid();
end $$;

create function public.set_puzzle(p_word text, p_riddle text) returns void
language plpgsql security definer set search_path = '' as $$
declare w text := upper(regexp_replace(coalesce(p_word, ''), '[^A-Za-z]', '', 'g'));
begin
  if not public.is_parent() then raise exception 'not_allowed'; end if;
  if w <> '' and (length(w) < 3 or length(w) > 8) then raise exception 'bad_word'; end if;
  update public.profiles
     set puzzle_word = nullif(w, ''),
         puzzle_riddle = nullif(trim(coalesce(p_riddle, '')), '')
   where id = auth.uid();
end $$;

revoke execute on function public.set_purse(numeric, boolean), public.set_puzzle(text, text) from public, anon;
grant execute on function public.set_purse(numeric, boolean), public.set_puzzle(text, text) to authenticated;
