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

## Homepage cache and rollout

The mainland and international projects opt into the same `/home-public` implementation in separate builds. The mainland project uses `EDGEONE_MAINLAND_PAGE_CACHE=1`, the international project uses `EDGEONE_INTERNATIONAL_HOME_CACHE=1`. Set only the matching flag before the build. Both default to off. The Vinext build excludes the proxy and this route. A change to either flag requires a rebuild.

Only anonymous HTML GET requests to `/` on the matching host qualify. Queries (including `home_retry` and `_rsc`), cookies, credentials, ranges, prefetches, Flight requests, server actions and explicit cache bypasses keep the dynamic route. The proxy does not match articles, media or APIs. Both homepages regenerate on the Next 60s interval. Mainland Next and EO allow 60s fresh and 60s stale during refresh (Next expireTime 120s). The international EO directive requests 15s fresh and mandatory revalidation. The international refresh hook and mainland publication endpoint operate independently. Next invalidation does not purge independent CDN copies. Check the public homepage after edits and withdrawals, and purge the homepage on EO when immediate removal is required.

On `guanyan.me` with `EDGEONE_MAINLAND_PAGE_CACHE=1`, successful workout API responses use these browser and shared cache lifetimes. Errors use `no-store`.

| Path | Browser | Shared |
| --- | ---: | ---: |
| `/api/workouts/workouts.json` | 0s | 30s |
| `/api/workouts/routes.json` | 60s | 300s |

The same mainland build gives `/favicon.ico`, `/icon.png` and `/apple-icon.png` a browser lifetime of 7 days (604800s) on `guanyan.me`. Next appends a content hash to each icon URL in the HTML.

Use `npm run build --ignore-scripts` with the intended flag, then `node test/smoke-home-cache.mjs mainland` (or `international` or `off`) to check the local standalone output. Compare two ordinary GETs with `Accept: text/html` after deployment. `X-Blog-Route: home-isr` identifies routing, `X-Nextjs-Cache` describes the Next cache and `EO-Cache-Status` describes edge hits. Verify that the edge preserves query parameters and skips stateful requests **before** cache lookup. If a bypass gets a cached HTML response, disable the flag, rebuild and purge `/`. Compare daily Cloud Functions GB-s and calls against the same traffic mix, including requests to media and APIs. A local hit cannot establish a billing reduction.

## Mainland publication

The workouts Worker compares the published timestamp against R2 every five minutes. It reuses the original generation time and filters out route data. A separate `mainland-check` workflow compares the four published snapshots every 30 minutes. Run `node scripts/check-mainland.mjs` for a read-only check. The workflow can replay a newer workouts or media release using its original timestamp. It allows 89 seconds for propagation after acknowledgement. A mismatch for posts or say requires checking the ECS publisher state and delivery logs. Only that publisher assigns versions for those resources. Never re-date old snapshots.


Configure `MY_BLOG_KV` on the mainland Edge Function and `EDGE_KV_PROXY_URL=https://guanyan.me/kv-content` in mainland Next. Deploy the receiving code first. Configure a separate `MAINLAND_PUBLICATION_SECRET` on the mainland Edge Function, mainland Next server and trusted publishing jobs only. Keep the international hook's credential separate. Avoid simultaneous writers for the same resource. Keep publisher clocks synchronized and preserve the publisher state directory across upgrades.

Rebuild the [ECS publisher](../ops/obsidian-publisher/README.md) for posts and say. Set the same dedicated publication credential on the shelf sync GitHub Actions job and the workouts Worker, then deploy that Worker. Shelf sync checks the confirmed snapshot again on unchanged runs. Workout sync sends the latest metrics after both R2 writes and retries with the next successful snapshot generation. It excludes route polylines. These jobs can still publish to the original services when mainland synchronization fails.

For emergency rollback, set `MAINLAND_PUBLICATION_DISABLED=1` on the mainland Edge Function, regenerate the homepage and purge cached HTML. This bypasses both copies on reads while allowing corrected publications. Verify the original service is healthy before switching. Remove the flag once the current revision has been delivered and verify it again.

A confirmed public snapshot is sent to `POST /api/publication` with a resource name, monotonic millisecond version and snapshot. A successful write invalidates `/home-public` in Next. Keep the entire stored record below 1 MiB. A valid empty snapshot withdraws the last entry. Do not delete the publication record for withdrawal, since that would re-enable fallback to the ordinary cache.

Mainland workout reads compare published metrics with a short-lived validated origin snapshot. The homepage requests `?current=1` and accepts `current` or `published`. Keep `?published=1` separate so delivery checks always see the real publication even if the public page has caught up through the origin. For other published resources, mainland `/home-public` and manual retries use `?published=1` and require `X-Edge-KV: published`. Ordinary cache hits cannot satisfy this check. Missing or invalid data falls back to the configured origin. International fresh reads continue to use the origin directly. If say remains unavailable, the homepage hides that section and partial annual counts and attempts a client refresh. A normal empty publication keeps its empty state.

After enabling a writer, verify the response marker and compare the actual content with the confirmed origin on `/kv-content/say?published=1` and the public list. Repeat after five minutes and after an edit and a withdrawal. Check the anonymous homepage separately. Inspect publisher failures promptly. A disconnected publisher can leave the last accepted version visible until a newer version reaches the mainland. For urgent removals, confirm a corrected publication, purge independent CDN copies and verify the affected routes. An unavailable origin can still affect images, videos, gallery manifests and workout routes.

Blob thumbnails remain on `app/thumbs/[...key]/route.ts` and are not routed through KV:
PUT, GET, DELETE, metadata and source fallback semantics are unchanged. KV is only for
complete validated JSON snapshots. Content writes must refresh or version the snapshot
keys before switching traffic.
