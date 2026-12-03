# Grade 8 graded-checkpoint pacing system (2026-12-03)

## What this is

Real user request: every ~2 sessions of genuinely active time (~90 minutes,
tracked only while the tab is actually visible — a background tab left open
overnight doesn't count), a Grade 8 student must complete one short,
AI-generated graded quiz reviewing whatever they actually covered since the
last one, before they can open anything else. The real score (not just
stars) goes to the teacher — graded out of 10 (the quiz is exactly 10
questions on purpose, so the score is naturally "X/10").

## How it works

- **Time/session tracking** (`public/lessons/grade8.html`, the checkpoint
  tracker block near `const completed = new Set()`): a 30-second tick while
  `!document.hidden` accumulates `activeMinutes`; a gap of 20+ minutes since
  the last tick counts as a new "sitting" (`sessionCount++`). State persists
  to both `localStorage` (instant, same-device) and `lesson_saves` under the
  stable id `__checkpointState__` (survives a different device/browser —
  reconciled on load via `loadCheckpointStateFromServer()`).
- **Trigger**: once `sessionCount >= 2 && activeMinutes >= 90`,
  `checkpointTriggerDue()` picks the next unused slot from the
  `g8checkpoints` pool (24 fixed slots, see MODULES), calls
  `/api/grade8/checkpoint` with the names of recently-passed stages, and
  opens it directly (bypassing the map).
- **Generation**: `lib/gemini.ts`'s `generateCheckpointQuiz()` asks Groq for
  10 real multiple-choice questions reviewing those specific stage names —
  not generic trivia. Auth-gated like every other AI route (security
  review, 2026-11-29).
- **Hard block**: `isChallengeLocked()` returns an explicit
  `ch.id !== _ckState.dueSlotId` the moment a checkpoint is due — nothing
  else opens until it's done, including a `?stage=` deep link or a closed
  tab reopened later (`checkpointOnLoad()` re-opens it on return).
- **Grading + teacher visibility**: the checkpoint is a completely ordinary
  `type:'quiz', isAssessment:true` stage — `checkQuiz()` grades it with ZERO
  special-casing, and `lib/grade-progress.ts` (the teacher dashboard's own
  parser, which reads grade8.html's live source directly) already surfaces
  any `isAssessment` stage's real score. `GradeProgressPanel.tsx` needed NO
  changes at all.
- `passCount: 0` on every slot — a low score still "passes" (unblocks
  progress). The score itself, not pass/fail, is the point.

## Three real bugs found by actually running this live (not just unit
## tests) — all now covered by `scripts/test-g8-checkpoints.mjs`

1. `CHALLENGES = MODULES...flatMap(m => m.stages.map(s => ({...s, mod:...})))`
   is a SHALLOW SPREAD COPY per stage, not a reference. Mutating the
   original stage object (found via `MODULES.find(isCheckpointPool)`) never
   reached what `selectChallenge()`/`checkQuiz()` actually read through
   `activeIdx` — the checkpoint opened correctly but always rendered 0
   questions. Fixed: mutate `CHALLENGES.find(...)` directly.
2. `isChallengeLocked()`'s checkpoint exemption only avoided the NEW
   `return true` — execution still fell through into the original linear-
   prerequisite chain, which locked the checkpoint anyway (it sits at index
   ~289, far past wherever the student actually is). Fixed: an explicit
   `return ch.id !== _ckState.dueSlotId` either way.
3. `QuestMap` hides itself right before its OWN `onOpen` click handler
   fires. Calling `selectChallenge()` directly (every checkpoint open does)
   skips that — the checkpoint rendered correctly UNDERNEATH a map that
   never went away. Fixed: explicit `QuestMap.hide()` at both direct-call
   sites.

## What's deliberately NOT done (scope, confirmed with the user)

- **Grade 7 is untouched.** This was scoped to Grade 8 only, to prove the
  mechanism first. Grade 7 would need its own pool module + the same
  tracker wiring — not automatic.
- **English only.** The AI-generated questions have no Russian translation,
  a real gap on a platform that otherwise fully supports Russian-speaking
  students (see `isDynamicQuiz` in grade8.html and the test's own comment).
  A static quiz's translation lives in `G8_RU_QUIZ`; a per-request
  AI-generated one would need either a bilingual generation call or a
  translation pass, wired into `renderQuiz()`'s existing `G8_RU_QUIZ[ch.id]`
  lookup at runtime instead of a static table entry.
- **The win-celebration UI always says "nailed it"/3 stars**, regardless of
  the REAL accuracy score — `checkQuiz()`'s pass-path reuses the same
  generic celebration every ordinary quiz gets. The number the teacher sees
  (`save_data.score`/`total`) is accurate regardless; only the student-
  facing congratulations text doesn't reflect a real 6/10 vs 10/10
  difference. Cosmetic, not functional.
- **24-slot pool ceiling.** `checkpointTriggerDue()` fails OPEN (logs an
  error, does nothing) if a class somehow exhausts all 24 — 24 × 90 real
  minutes ≈ 36 hours of active class time, a generous full-year ceiling,
  but genuinely untested against a real year of usage.
- **No email notification** for a new checkpoint score — relies entirely on
  the teacher dashboard's existing `GradeProgressPanel`. Email delivery is
  currently broken platform-wide pending the Resend domain-verification fix
  (separate, already-tracked issue) — revisit adding a notification once
  that's resolved.
