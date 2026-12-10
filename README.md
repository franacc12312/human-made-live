# Human Made — Bring Back Art

One shared canvas. One human. Fifteen seconds.

Next.js, Supabase Postgres/Realtime/Storage, perfect-freehand, Vercel.

## Run

1. `npm ci`
2. Copy `.env.example` to `.env.local` and configure a dedicated Supabase project.
3. Apply `supabase/migrations`, enable anonymous sign-ins, and create public bucket `wall` (the migration creates it).
4. `npm run dev`

Anonymous Supabase Auth provides a persistent viewer identity without a login screen. The artist name and viewer ID are saved locally. Only `advance_turn()` can change queue status; a transaction advisory lock and unique partial indexes prevent overlapping turns. The database verifies stroke ownership and deadlines before broadcasting. Clients recover existing canvas strokes when joining mid-turn.

The Wall threshold is `public.settings.wall_threshold` (default 10), mirrored by `WALL_THRESHOLD` in `lib/room.ts` as an initial UI fallback. Set both to 5 for a demo. A turn snapshots its threshold at start.

## Secrets

`.env*` and `.vercel/` are ignored. `SUPABASE_SERVICE_ROLE_KEY` is server-only and must never have a `NEXT_PUBLIC_` prefix. Configure it in Vercel environment variables, never in browser code. Rotate it after the hackathon if the project stays live.

## Checks

`npm run typecheck` and `npm run build`.
