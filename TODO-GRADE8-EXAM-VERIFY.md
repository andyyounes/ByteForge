# Grade 8 exam server-side re-verification (2026-12-03)

## What this closes

Every lesson page on ByteForge grades a student's code **in their own
browser**, then POSTs the result (`passed`, `xpEarned`, exam `stars`) to
`/api/lesson-saves`. That route used to trust the client completely — any
student could open DevTools, replay the save request with `passed:true` and
no real code, and the server would record a fake exam pass and email the
teacher a real "exam submitted" notification.

`lib/grade8-exam-verify.ts` closes this for **`examRecipe`** (Grade 8's one
practical exam, the only result with real grading stakes today): it launches
a real headless Chromium server-side, renders the submitted HTML/CSS/JS the
exact same way the student's own browser does (`buildWebSrcdoc`), and
re-runs the exact same grading functions (`buildWebLog` / `examCriteria` /
`examPolishCriteria` / `examStars` / `examXpForStars`, all ported verbatim
from `public/lessons/grade8.html`) to get an independent verdict.
`app/api/lesson-saves/route.ts` uses THAT verdict instead of whatever the
client claimed, whenever `lesson === 'grade8' && challengeId === 'examRecipe'
&& saveData.submitted === true`.

Tested in `scripts/test-exam-verify.mjs` (part of `npm test`): an empty
submission, a DevTools-style fake claim, a genuine minimal pass, and full
polish all produce the correct verdict through the real verification path.

## What this does NOT cover

- **Every other challenge, on every grade, still trusts the client.** This
  was deliberately scoped to the one exam with real stakes, not a general
  framework. A student can still fake their way through ordinary practice
  exercises — low stakes (they're only cheating themselves), but worth
  knowing this isn't solved everywhere.
- **The exam's `allowUpload` image** isn't independently verified — only
  that an `<img>` tag exists, same as the browser-side check.
- If Grade 8 ever gets a second graded exam, or another grade gets a real
  exam with stakes, this needs the same treatment — it is NOT automatic.

## Deployment notes (Vercel)

- `playwright-core` + `@sparticuz/chromium` are added as **production**
  dependencies (they run at request time, not just at build time).
- Both are listed in `next.config.ts`'s `serverExternalPackages` — webpack
  must not try to bundle a binary Chromium build.
- `app/api/lesson-saves/route.ts` sets `export const maxDuration = 60` —
  a cold-started headless Chromium launch can take longer than the default
  serverless timeout. This only raises the ceiling; every other call through
  this route (the vast majority of traffic) is unaffected.
- `verifyExamRecipe()` branches on `process.env.VERCEL` /
  `AWS_LAMBDA_FUNCTION_VERSION`: locally it launches whatever Chromium
  `npx playwright install chromium` downloaded; in production it uses
  `@sparticuz/chromium`'s Lambda-compatible binary. **This production path
  has not been verified against a real Vercel deployment from this session**
  — the logic itself is tested and correct (see test suite above), but the
  actual cold-start behavior, memory usage, and bundle size on Vercel's
  infrastructure should be confirmed with a real deploy before fully relying
  on it under load.
