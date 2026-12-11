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
secret and call the protected refresh endpoint from the release environment.

Blob thumbnails remain on `app/thumbs/[...key]/route.ts` and are not routed through KV:
PUT, GET, DELETE, metadata and source fallback semantics are unchanged. KV is only for
complete validated JSON snapshots. Content writes must refresh or version the snapshot
keys before switching traffic.
