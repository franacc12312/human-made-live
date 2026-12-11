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

`npm run test:unit` verifies queue synchronization under slow and out-of-order responses without connecting to Supabase. `npm run test:ready` verifies confirmation acknowledgements, duplicate clicks, ownership, and expired checks against an idle test room, then removes its temporary data.

## Deployment

- Live app: https://human-made-live.vercel.app
- Public source: https://github.com/franacc12312/human-made-live
- Vercel automatically deploys pushes to `main`; failed builds do not replace the live release.
- Set the two `NEXT_PUBLIC_SUPABASE_*` values and server-only `SUPABASE_SERVICE_ROLE_KEY` in Vercel's production environment.

## Verified behavior

Three independent browser identities joined the same room, accepted readiness checks, drew in turns, and received each other's live ink. Presence showed three viewers; likes and floating reactions synchronized. Desktop and 390px mobile layouts were inspected.

The integration scripts additionally verify concurrent handoff, exact database deadlines, skipping absent artists, rejecting unauthorized writes/self-likes/duplicate likes, and deleting rejected artwork. The Wall test uses the default threshold of 10 distinct spectator likes and verifies the production PNG URL and idempotent concurrent exports. Both scripts remove only the test records and anonymous identities they create.

Run `npm test` only against a dedicated test project or an idle room: it creates real temporary queue entries and waits for real 5/15-second deadlines. It requires `.env.local` with the server key. `TEST_APP_URL` can point the Wall test at a preview with the same database.

Ink is broadcast on an authenticated receive-only channel after a database ownership/deadline check. Emoji reactions use a separate public channel. Qualifying artwork is rendered on the server from stored strokes, so saving does not depend on the artist keeping the tab open. A client recovery loop retries missed exports. Nonqualifying strokes are deleted at turn completion; only queue metadata remains.

The app intentionally uses anonymous browser identities, not proof of unique humans. Clearing browser storage creates a new identity. Anonymous sign-up limits and moderation should be revisited for a larger public launch.
