/*!
 * ByteForge offline cache — Service Worker.
 *
 * Strategy: cache-first with network-fallback-and-fill, for same-origin
 * lesson assets AND the CDN scripts a lesson's editor actually loads
 * (CodeMirror, Blockly, Pyodide, sql.js). No fixed file manifest to
 * maintain — the first time a student opens a lesson while online, every
 * request it makes gets cached automatically as a side effect, so a later
 * fully-offline open is served entirely from cache. This matters
 * especially for Pyodide, which lazily fetches dozens of files (its wasm
 * runtime, the Python stdlib) depending on what a script actually imports —
 * hand-listing them would be guesswork and would silently go stale.
 *
 * Deliberately NOT caching:
 *  - /api/* (always needs a real server round-trip; lesson-saves.js's own
 *    offline queue — see public/js/lesson-saves.js — handles THAT offline
 *    story, a cached API response would be actively wrong here)
 *  - the Next.js app shell itself (/, /student/*, /teacher/*, /login) —
 *    that's Phase 2 of TODO-OFFLINE.md, a separate, bigger decision
 *    (the auth middleware's own network dependency), not this file's job
 */

// Bumped v1 -> v2 (2026-11-10): a real student/teacher hit this directly —
// the live server had every Grade 9 fix deployed (confirmed via a direct
// curl fetch), but a browser that had already cached grade9-missions.html
// under cache-first kept serving the old copy indefinitely, since nothing
// ever invalidated it. Bumping this string is what actually fixes that:
// activate() below already deletes any cache NOT matching CACHE_NAME, so a
// version bump here evicts every old cached file on next load. This needs
// to happen again any time a cached lesson/js file changes in a way
// students need immediately — it is not automatic.
// Bumped v2 -> v3 (2026-11-10): forgot this step on the very next
// grade9-missions.html edit (the Flowgorithm-hexagon loop-diagram redesign)
// right after writing the note above — proof it really isn't automatic.
// Bumped v3 -> v4 (2026-11-10): real connector lines (ticks/branches) for
// the Decision diamond in the same file's static flowchart diagrams.
// Bumped v4 -> v5 (2026-11-10): Foundations 3 resequenced (Build-a-Flowchart
// moved earlier, new fcw1-fcw6boss "design your own" tier added) — a big
// enough mission-list/TIERS change that a returning browser must not serve
// the old version from cache.
// Bumped v5 -> v6 (2026-11-10): collapsed 6 Flowgorithm sub-tiers into 1 —
// map was showing 9 separate "FOUNDATIONS 3" world-cards instead of 4.
// Bumped v6 -> v7 (2026-11-10): Foundations 3's intro tier now interleaves
// lesson->exercise->lesson->lesson->exercise instead of 3 lessons in a row
// then both exercises.
// Bumped v7 -> v8 (2026-11-10): flowchart builder usability fixes — default
// Start/End skeleton, click-a-connector-to-insert-a-shape, Assign-target
// validation against Declared variables, variable-name autocomplete.
// Bumped v8 -> v9 (2026-11-10): animated "How It Works" guide for the
// flowchart builder, auto-played once per browser, replayable any time.
// Bumped v9 -> v10 (2026-11-10): 20px grid-snap while dragging flowchart
// shapes (with a visible dot grid), plus a real layout-timing bug fix —
// a newly-seeded/inserted/restored connector line was drawn bent because
// drawConnections() ran before the browser laid out the just-added shape.
// Bumped v10 -> v11 (2026-11-10): adding any shape (Declare, Assign,
// Decision...) now opens its real configuration dialog immediately with
// blank fields, matching real Flowgorithm, instead of pre-filling a
// guessed value ("n = n + 1") that looked like a real decision already made.
// Bumped v11 -> v12 (2026-11-25): grade8.html — moved the "variable that
// survives between clicks" quiz earlier (right after the click-handler
// intro, before the first click exercise) instead of right before the one
// exercise that needed it two stages later.
// Bumped v12 -> v13 (2026-11-25): lesson-saves.js — a submitted exam/
// challenge could be lost for good if the student navigated away before
// its fire-and-forget save finished; added a pagehide->sendBeacon safety
// net for in-flight saves. Also hardened electron/main.js's profile
// save/load (not web-cached, but the same release).
// Bumped v13 -> v14 (2026-11-29): Blockly (grade7.html, blockly.html,
// blockly-turtle.html) rendered the trashcan/zoom icons empty — it's loaded
// as separate compressed.js <script> tags, so it can't auto-detect its own
// media path, and fell back to a hardcoded default (blockly-demo.appspot
// .com/static/media/) that 404s today. Pointed `media` at the real unpkg
// CDN path for the exact pinned version instead.
// Bumped v14 -> v15 (2026-12-03): real save-reliability fix — every
// debounced draft-autosave (grade7/8/9) now flushes immediately on
// pagehide/Ctrl+S instead of silently losing an edit made within the
// debounce window (lesson-saves.js's new debounce()/flushPendingSaves()).
// Grade 8 also gained a draft-autosave on typing at all — it used to only
// ever save on an explicit Run/Check click.
// Bumped v15 -> v16 (2026-12-03): grade7.html — a new console error could
// render fully off-screen with NO way to reach it on a short window/laptop
// screen (.right-panel was overflow:hidden, so excess content was just
// clipped, not scrollable). Switched to overflow-y:auto and made a new
// error line call scrollIntoView so it's actually visible immediately.
// Bumped v16 -> v17 (2026-12-03): lesson-saves.js — added a beforeunload
// "unsaved changes" warning (only when a debounced draft is genuinely still
// pending), and extended the real debounce()/flushPendingSaves() save
// infra (previously grade7/8/9-missions only) to grade9.html, igcse-y1.html,
// igcse-y2.html, as-level.html, and a-level.html, closing the same
// lost-on-navigate-away gap on every remaining lesson page that had it.
// Bumped v17 -> v18 (2026-12-03): grade8.html — the graded checkpoint was
// 100% multiple-choice; it's now a genuine mix (5 MC + 2 typed free-response,
// AI-marked for meaning + 1 real coding exercise, AI-graded by criteria met
// with partial credit, applying what the student actually just learned).
// Bumped v18 -> v19 (2026-12-04): grade8.html/quest-map.js — the graded
// checkpoint was completely invisible on the map until the exact moment it
// came due, making it feel like it didn't exist. Added one synthetic
// "📝 Graded Checkpoints" status node, always visible, showing "not due
// yet" vs. "ready" — real user request, the exam already works this way.
const CACHE_NAME = 'bf-offline-v19'

// Same-origin paths this service worker is allowed to cache. Everything
// else same-origin (notably /api/*) is left completely alone — fetch
// events for paths outside this list and outside ALLOWED_CDN_ORIGINS just
// fall through to the network with no caching at all.
const ALLOWED_SAME_ORIGIN_PREFIXES = ['/lessons/', '/js/', '/images/', '/resources/']

const ALLOWED_CDN_ORIGINS = [
  'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
]

function isCacheable(url) {
  if (url.origin === self.location.origin) {
    return ALLOWED_SAME_ORIGIN_PREFIXES.some(p => url.pathname.startsWith(p))
  }
  return ALLOWED_CDN_ORIGINS.includes(url.origin)
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(names =>
      Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n)))
    ).then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return // never cache a POST (saves go through lesson-saves.js's own queue)

  let url
  try { url = new URL(req.url) } catch { return }
  if (!isCacheable(url)) return

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req)
      if (cached) return cached
      try {
        // mode:'no-cors' lets this succeed for cross-origin CDN requests
        // that don't send CORS headers — the response is "opaque" (can't
        // read its status/body from JS), but the Cache API can still store
        // and later REPLAY it byte-for-byte, which is all offline loading
        // actually needs.
        const isCrossOrigin = url.origin !== self.location.origin
        const response = await fetch(isCrossOrigin ? new Request(req, { mode: 'no-cors' }) : req)
        // An opaque response always reports status 0 — never treat that as
        // a failure. A same-origin response we CAN inspect, so only cache
        // genuine successes.
        if (response.type === 'opaque' || response.ok) {
          cache.put(req, response.clone())
        }
        return response
      } catch (e) {
        // Genuinely offline and not cached yet — nothing more this file can
        // do; the request fails exactly as it would with no service worker
        // at all.
        throw e
      }
    })
  )
})
