# EdgeOne Makers KV

Next SSR runs on Node and cannot read a Makers KV binding reliably. The independent
Edge Function in `edge-functions/kv-content/[[default]].js` reads and refreshes bounded
JSON snapshots; SSR calls it through `EDGE_KV_PROXY_URL` and keeps the existing public
Worker fallback when the proxy is missing, invalid, unavailable, or over 1 MiB.

Configure the function with the `MY_BLOG_KV` binding and set the SSR variable to its
HTTPS URL. The function exposes only the five named resources. GET is public
read-through; POST /<resource> is a protected refresh operation requiring the
runtime-only EDGE_KV_REFRESH_SECRET. Never put a token or secret in the repository.

Keys are fixed and centrally defined; compatibility aliases shelf and
workouts-routes map to media and workoutRoutes. Refresh fetches and validates
JSON from the fixed upstream, enforces the 1 MiB limit, then writes KV. The
repository does not wire an external publisher secret into CI; configure that
secret and call the protected refresh endpoint from the release environment. If the
secret is absent, POST refresh is closed with a route-like 404 and never reveals
whether KV is bound.

The Next app also exposes `POST /api/revalidate` for the international ISR entry. It
accepts the same runtime-only Bearer secret and a fixed resource list (all five
resources by default). It refreshes every selected KV snapshot first, then calls
`revalidatePath('/home-public')`; a failed refresh never invalidates the page. If
`EDGE_KV_PROXY_URL` is intentionally absent, it performs a bounded health/read check
against the fixed publication endpoints and lets SSR read them directly before
invalidating. This fallback adds no publisher URL configuration and does not affect
the mainland site or any other page.

The real Cloudflare snapshot publishers call the endpoint only after a confirmed
active snapshot write. `ops/obsidian-publisher/snapshot-cycle.mjs` is shared by the
posts and say ECS publishers, so it covers edits and withdrawals; the shelf sync
calls it after its conditional snapshot PUT succeeds. The call is best-effort: a
missing runtime secret skips it, while HTTP, redirect, and timeout failures are
visible without rolling back the already successful snapshot publication. The
endpoint is fixed to `https://blog.guanyan.me/api/revalidate`; no public client
receives the runtime secret. No Git push hook is involved.

The isolated `/home-public` route passes an explicit `fresh` read mode to its
shared homepage data readers. In that mode they skip KV and use their fixed
publication origins with `cache: 'no-store'`, regardless of whether the refresh
secret exists. Ordinary pages and dynamic fallbacks do not pass this mode and keep
their KV acceleration. A failed upstream read retains the existing safe behavior:
invalid/missing posts or say data render their empty state, workout failures render
no activities, and a shelf failure keeps the bundled shelf; a valid empty snapshot
is accepted as empty and is not replaced by an older KV record.

Blob thumbnails remain on `app/thumbs/[...key]/route.ts` and are not routed through KV:
PUT, GET, DELETE, metadata and source fallback semantics are unchanged. KV is only for
complete validated JSON snapshots. Content writes must refresh or version the snapshot
keys before switching traffic.
