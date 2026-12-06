# Book Nook

A small home-screen web app for one family: a teen tracks the books she owns, wants and is reading, and asks Dad to buy one in hardcover or paperback. Dad approves, buys it through a store link, and marks it ordered. When it arrives, it moves onto her shelf.

- **App:** plain HTML/CSS/JS, no build step. Installable PWA with an Android share target (`manifest.webmanifest`).
- **Data:** Supabase (auth, Postgres with row-level security, edge functions `notify` and `resolve-link`). Schema: `supabase/migrations/001_init.sql`.
- **Book info:** Open Library and Google Books, keyed by ISBN.
- **Demo:** open the app with `?demo` for a practice copy stored only in the browser.

Logins are invite-only and use usernames: add `username@booknook.invalid` (or a real email) to `public.allowed_members` with role `parent` or `reader` before that person creates a login. The `.invalid` domain never receives mail, so the parent resets the reader's password from Settings (edge function `reset-password`).
