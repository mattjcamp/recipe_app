# Setup

Phase 1 scaffold: shared grocery lists + recipes on Next.js (App Router) +
Supabase.

## 1. Supabase project
1. Create a project at https://supabase.com.
2. In the SQL editor, run the files in `supabase/` in order:
   - `schema.sql` — tables, RLS policies, triggers
   - `seed.sql` — starter ingredient catalog
   - `storage.sql` — recipe-photos bucket + policies
   - `invites.sql` — secure accept/preview functions for family invites
   - `catalog_links.sql` — one master item per thing: auto-links recipe,
     pantry and list rows to the item catalog, aliases, merge (run after the
     others; safe to re-run)
   - `recipe_categories.sql` — recipes in several categories, and the family
     category list with pins
   - `meal_items.sql` — catalog items and markdown notes in meals and on the
     meal plan (safe to re-run)
   - `item_prices.sql` — price log on catalog items (store, price, size,
     date); also updates merge and backup restore (safe to re-run)
   - `recipe_feed.sql` — optional: read-only list of recipes with calories and
     protein per serving, for the fitness app (safe to re-run; the file says how
     to make its key)
   - `timer_alerts.sql` — optional: notifications when a cooking timer ends
     while the phone is locked. Also needs the Edge Function in
     `functions/timer-alerts`; the SQL file lists the steps
3. Enable Realtime for `grocery_list_items` (Database → Replication, or it's on
   by default for the `supabase_realtime` publication — add the table if not).
4. (Optional) In Auth settings, keep "Confirm email" on for production.

## 2. Environment
```
cp .env.local.example .env.local
```
Fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from
Project Settings → API.

## 3. Run
```
npm install
npm run dev        # http://localhost:3000
npm run typecheck  # tsc --noEmit
npm run build      # production build
```

## What's here
- `middleware.ts` + `src/lib/supabase/*` — auth session refresh, route gating,
  browser/server clients.
- `src/app/login`, `signup`, `onboarding` — auth and family creation.
- `src/app/(app)/lists` — grocery lists; the detail view subscribes to Supabase
  Realtime so checked-off items sync live across family members.
- `src/app/(app)/recipes` — recipe list/create/detail, including the
  "add ingredients to a grocery list" glue feature.

- `src/app/(app)/family` — manage members and send invite links.
- `src/app/join/[token]` — public page where an invitee previews and accepts an
  invite; sign-in/sign-up carry a `next` param back to the join page.

## Not yet built (later phases)
Recipe photo upload wiring, pantry, meal planner, macros, and recipe URL import
(parse Schema.org JSON-LD).
