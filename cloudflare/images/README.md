# Blog image WebP Worker

This Worker exposes a WebP view of the existing `blog-images` R2 bucket and the
authenticated gallery endpoints used by the iPhone Shortcut.
The original JPEG, PNG and other R2 objects stay unchanged. The public URL keeps
the original object key, so the Obsidian plugin can insert a `.webp` public URL
without renaming or overwriting the uploaded object.

## Why a separate service

The existing public image domain is fronted by EdgeOne and returns the original
JPEG even when the browser sends `Accept: image/webp`. Cloudflare's Images
transformation URL also failed to return WebP for this zone, while image resizing
was active. A dedicated Worker avoids weakening the existing CDN cache and gives
the blog an explicit WebP URL contract.

The Worker uses `img.215320.xyz/*`, including `/webp/*`, authenticated gallery
operations, and explicit redirects/aliases for archived public images.
The EdgeOne-backed `img.guanyan.me/webp/*` address uses the same image service.

## Request contract

The current contract is the versioned variant route emitted by
`lib/blog-images.mjs`:

```
/webp/v2/{preset}/{width}/{focus}/blog/obsidian/{key}
/webp/v2/original/blog/obsidian/{key}
/webp/v2/info/blog/obsidian/{key}
```

`preset` controls framing, `width` is the requested box, and `focus` selects the
crop anchor. `fit` and `full` keep the source aspect ratio (so `focus` is pinned
to `center`); the others crop to a fixed ratio:

| preset | ratio | used by |
| --- | --- | --- |
| `fit` | source | body images, covers, gallery rows |
| `full` | source, long edge ≤ 3840 | lightbox |
| `square` | 1:1 | short-note photo tiles |
| `landscape` | 4:3 | food cards, two-up gallery moments |
| `wide` | 16:9 | single-column wide frames |
| `cover` | 3:1 | list-page post cover stream |
| `banner` | 2:1 | article and food detail heroes |
| `content` | 16:10 | inline `cover` images |

Cropping uses `fit: crop` with `gravity` (`auto`, `face`, `center`, `top`).
`crop` fills and crops like `cover` but never upscales, so a small source is not
blown up into blur; the card CSS still covers whatever comes back. `full` caps
both width and height at 3840, because bounding only the width would let a
portrait decode to roughly 5760 px tall in the lightbox.

For `center`, gravity is omitted to use the documented default; crop anchors
are sent only for `auto`, `face`, or `top`.

Quality is part of the preset contract: 75 for tiles and cards, 82 for `full`.

- Versioned raster variants always return `image/webp`, regardless of `Accept`.
  Live validation showed EdgeOne reusing a cached WebP for `Accept: image/jpeg`
  despite `Vary: Accept`. Fixed-format paths remove this cache-key dependency.
  The Images binding was verified to encode WebP for generic Accept requests.
- The public link may retain `.webp`; the Worker maps it to the original `.jpg`,
  `.jpeg`, `.png`, `.gif`, `.svg` or `.webp` object.
- `/webp/v2/original/...` explicitly serves stored bytes, and is also the target
  for temporary conversion-error fallbacks. Legacy negotiation is retained only
  on old `/webp/blog/...` URLs; the blog emits v2 URLs.
- Encoder errors (including exhausted quota) redirect to the same separate
  original route with `Cache-Control: no-store`; original bytes never receive a
  variant ETag or get stored under the thumbnail URL. R2 outages still return
  a non-cacheable 502. Redirects are relative to preserve the public EdgeOne host.
- `/webp/v2/info/...` reports real dimensions (plus format and size) via the
  free `.info()` call, for layout-stable `width`/`height` attributes.
- SVG sources are passed through untouched: Cloudflare Images cannot decode
  vectors, and `info` answers `415` for them.
- `HEAD` returns the same metadata for either representation, without a body.
- `/health` is a small, uncached health check.
- `/internal/gallery/albums` creates a private album record. The Shortcut then
  uploads each converted JPEG to `/internal/gallery/albums/{id}/photos`.
- `GET /internal/gallery/albums` lists album records, publication state and
  image metadata for the protected manager and Obsidian mirror notes, and
  `DELETE /internal/gallery/albums/{id}` removes its source photos and record.
  Deleting a published album first hides it, triggers EdgeOne, and restores the
  album if the deployment request fails.
- `/internal/gallery/albums/{id}/publish` marks the album public before calling
  `EDGEONE_DEPLOY_WEBHOOK`. A webhook failure restores the prior private state.
- `/internal/gallery/admin` serves a small visual manager. The page shell is
  public, but it cannot read or change albums until the user supplies the upload
  token. The token remains in page memory and is never stored.
- `/webp/gallery-manifest` returns only published albums and uses
  `Cache-Control: no-store`. The site combines them with Obsidian albums.

All `/internal/gallery/*` requests require
`Authorization: Bearer $GALLERY_UPLOAD_TOKEN`. The Worker route must therefore
cover:

```text
img.215320.xyz/*
```

Album records stay in the private `blog-system` bucket under
`internal/gallery/albums/`. The `blog-images` bucket contains image originals
from both Obsidian and iPhone under `blog/obsidian/{year}/{month}/`; gallery
filenames include the album ID and photo order, independently of the public slug.
`.webp` is a public view generated
at request time. The API allows 100 photos per album and 20 MiB per photo, the
Images binding's documented input limit. The iPhone Shortcut converts HEIC to
JPEG first. The Worker also accepts `image/heic` and `image/heif` for Enterprise
Cloudflare Images plans that can decode them.

Album creation accepts an optional `slug` of up to 64 lowercase ASCII letters,
numbers and separating hyphens. English titles provide a default; other titles
default to `album`, with sequential suffixes for collisions. Public URLs do not
include a date or UUID. Historical `aliases` redirect to the canonical album URL.

`blog-archive` (the one-time migration archive) has been retired: its binding and
the legacy CDN path are gone. `blog-images` and `blog-system` have no public
domain. Exact image aliases in
`blog-system/image-aliases.json` preserve previously shared image links; database,
lock and metadata objects are not exposed. The one-time migration verifies
destination hashes before removing original objects.

Legacy links (`/webp/blog/obsidian/...`) keep working. The old Next.js loader
appends `?imageMogr2/thumbnail/{w}x/quality/{q}/format/webp`; the Worker parses
those two numbers and snaps them onto fixed ladders: the requested width rounds
up to the next Next.js size (32 … 384, 640 … 2400) and quality rounds to the
nearest of 60/70/75/80/82/90. For legacy links the non-WebP fallback stays
`Cache-Control: no-store` with `Vary: Accept`, since there is no separate URL to
send it to.

## Cache keys and quota

Every transformed response variant carries an ETag that includes the preset, width, focus and
quality, so a tile and a hero never share a validator. Successful variants are
`public, max-age=31536000, immutable`.

Widths outside the ladder are rejected (`404`) rather than snapped, because the
URL is the cache key and must describe exactly one output. Clamping alone would
still leave 2,400 possible widths per image, so a crawler walking
`thumbnail/1x` … `thumbnail/2400x` could exhaust the monthly quota.

Cloudflare Images Free includes 5,000 unique transformations per month. Repeated
requests for the same image and parameters count once per calendar month, and the
site emits a fixed set of widths for its `srcset`, so normal browsing requests only the sizes actually selected by browsers.
The theoretical ceiling remains hundreds of combinations per image across all
presets and focal points: bounded widths are not a monthly spending cap.
Quality and format do not create separate billable transformations under the
current pricing rules. Free-plan overage rejects new conversions; an Images
Paid plan charges $0.50 per 1,000 beyond the included 5,000. Worker, R2 and
EdgeOne costs are separate. Versioned variants are explicit WebP resources and do not negotiate output format.

Deploy with:

```sh
pnpm dlx wrangler@latest secret put GALLERY_UPLOAD_TOKEN --config cloudflare/images/wrangler.jsonc
pnpm dlx wrangler@latest secret put EDGEONE_DEPLOY_WEBHOOK --config cloudflare/images/wrangler.jsonc
pnpm dlx wrangler@latest deploy --config cloudflare/images/wrangler.jsonc
```

No credentials belong in this directory. Authentication stays in the local
Wrangler profile or the Cloudflare dashboard.

## Orphan cleanup

`POST /internal/gallery/r2-cleanup` uses the same bearer token as gallery ingest.
It scans `blog/obsidian/`, protects the supplied `protectedSources`, and protects
media belonging to albums whose IDs are not in `managedAlbumIds`. Only
unreferenced objects uploaded more than 15 days ago are eligible.

Requests default to `dryRun: true`. A real deletion must set
`dryRun: false` and `confirm: "delete-unreferenced-r2"`. The ECS publisher calls
the preview first, then the confirmed request only after the deployed site
revision is verified.

## Rollout and verification

See [the deployment assessment](../../docs/image-pipeline.md) for observed live
responses, required EdgeOne rules, deploy order, visual checks and rollback.
Deploy the v2 Worker before publishing a site that emits v2 URLs. The deployment
assessment records verification and the rollback version.
