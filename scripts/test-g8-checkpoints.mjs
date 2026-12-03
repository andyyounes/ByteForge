// Verifies Grade 8's graded-checkpoint pacing system (public/lessons/
// grade8.html's checkpoint tracker + the g8checkpoints pool + lib/
// grade-progress.ts's teacher-dashboard parsing).
//
// Three real bugs were found and fixed by actually running this live in
// Electron before this test existed — each one is a specific tripwire here
// so it can't silently come back:
//  1. CHALLENGES holds a SHALLOW SPREAD COPY of each stage
//     ({...s, mod:...}), not a reference to the original — mutating the
//     original object inside MODULES.find(isCheckpointPool) never reached
//     what selectChallenge()/checkQuiz() actually read through activeIdx.
//     The checkpoint opened correctly but always rendered 0 questions.
//  2. isChallengeLocked()'s checkpoint exemption only avoided the NEW
//     "return true" — execution still fell through into the ORIGINAL
//     linear-prerequisite logic below, which locked checkpoint1 anyway
//     (it sits at index ~289, far past wherever the student actually is).
//     selectChallenge(theCheckpointIndex) silently no-opped.
//  3. QuestMap hides itself right before ITS OWN onOpen click handler
//     fires — calling selectChallenge() directly (bypassing that click
//     flow entirely, which every checkpoint open does) skips that step,
//     so the checkpoint rendered correctly UNDERNEATH a map that never
//     went away.
import { readFileSync } from 'fs'

const ROOT = 'c:/Users/user/Downloads/ICT website'
const html = readFileSync(ROOT + '/public/lessons/grade8.html', 'utf8')

let pass = 0, fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('✓ ' + m) } else { fail++; console.log('✗ ' + m) } }

// ── Bug #1 tripwire — mutate CHALLENGES, not the original MODULES object ──
ok(/const stage = CHALLENGES\.find\(c => c\.id === slotId\)/.test(html),
  'checkpointTriggerDue() mutates the CHALLENGES entry directly (not the original object nested in MODULES, which a later spread copy would never see)')
ok(!/const stage = pool && pool\.stages\.find/.test(html),
  'the old (buggy) "find it inside the pool module" lookup is gone, not just supplemented')

// ── Bug #2 tripwire — explicit early return, not just avoiding one branch ─
ok(/if \(_ckState\.dueSlotId && ch\) \{\s*\n\s*\/\/[^\n]*\n(\s*\/\/[^\n]*\n)*\s*return ch\.id !== _ckState\.dueSlotId\s*\n\s*\}/.test(html),
  'isChallengeLocked() EXPLICITLY returns for a due checkpoint either way — doesn\'t fall through into the normal linear-prerequisite chain below, which would re-lock a checkpoint sitting at a high index')

// ── Bug #3 tripwire — QuestMap.hide() before every direct selectChallenge ─
const triggerDueBody = html.slice(html.indexOf('async function checkpointTriggerDue'), html.indexOf('async function checkpointTriggerDue') + 3400)
ok(/QuestMap\.hide\(\)[\s\S]*?selectChallenge\(STAGE_INDEX\[stage\.id\]\)/.test(triggerDueBody),
  'checkpointTriggerDue() hides the map before opening the checkpoint (selectChallenge() alone does not)')
const onLoadBody = html.slice(html.indexOf('function checkpointOnLoad'), html.indexOf('function checkpointOnLoad') + 1200)
ok(/QuestMap\.hide\(\)[\s\S]*?selectChallenge\(idx\)/.test(onLoadBody),
  'checkpointOnLoad()\'s re-open-on-return path also hides the map first')

// ── The pool itself: 24 real, teacher-visible assessment slots ────────────
{
  // Starts from the same point test-g8-challenges.mjs does — several real
  // stages' text/checks close over helpers (figCode, COLOR_PALETTE, etc.)
  // defined between there and MODULES itself.
  const s = html.indexOf('// ── Colors & Shading — shared palette data')
  const e = html.indexOf('const CHALLENGES = MODULES')
  const ctx = html.slice(s, e)
  const { MODULES } = new Function(ctx + '\nreturn { MODULES }')()
  const pool = MODULES.find(m => m.isCheckpointPool)
  ok(!!pool, 'a g8checkpoints pool module exists in MODULES')
  ok(pool && pool.live === true, 'the pool is live (so CHALLENGES/STAGE_INDEX/grade-progress.ts all include it)')
  ok(pool && pool.stages.length === 24, 'the pool has exactly 24 checkpoint slots')
  ok(pool && pool.stages.every(st => st.type === 'quiz' && st.isAssessment === true && st.isDynamicQuiz === true),
    'every slot is a real quiz, flagged isAssessment (teacher sees the score) and isDynamicQuiz (test harness skips the Russian-translation check — there\'s genuinely nothing static to translate)')
  ok(pool && pool.stages.every(st => typeof st.check === 'function'),
    'every slot has a (vestigial) check() so generic tooling that assumes one exists on every stage doesn\'t crash')
}

// ── showJourney() never renders the pool as a visible map world ───────────
ok(/MODULES\.filter\(m => !m\.isCheckpointPool\)\.map/.test(html),
  'showJourney() filters the checkpoint pool out before building the map — it only ever opens via checkpointTriggerDue(), never by browsing')

// ── Teacher-dashboard parsing (lib/grade-progress.ts reads this same live
// source — a real end-to-end check, not just grade8.html in isolation) ────
{
  const { getGradeMeta } = await import('../lib/grade-progress.ts')
  const meta = getGradeMeta('grade8')
  const cp1 = meta.byId.get('checkpoint1')
  const cp24 = meta.byId.get('checkpoint24')
  ok(!!cp1 && cp1.isAssessment === true, 'lib/grade-progress.ts (the teacher dashboard\'s own parser) recognises checkpoint1 as a real assessment')
  ok(!!cp24 && cp24.isAssessment === true, '...and checkpoint24 (the far end of the pool)')
}

// ── Coverage-tracking hooks exist at all 3 real pass paths ────────────────
// 4 occurrences total: the function's own definition, plus 3 real call
// sites (web-story pass, Python pass, and checkQuiz()'s own non-checkpoint
// branch, checked separately below).
ok((html.match(/checkpointRecordStage\(ch\)/g) || []).length === 4,
  'checkpointRecordStage(ch) is called from all 3 real pass paths (web-story, Python, and ordinary quizzes), not just defined')

// ── A checkpoint no longer goes through the generic exact-match checkQuiz()
// at all — it has its own weighted/AI-marked dispatch. See
// renderCheckpointQuiz()/checkCheckpointPhase1()/checkCheckpointCode().
ok(/function checkQuiz\(\) \{\s*\n\s*const ch = CHALLENGES\[activeIdx\]\s*\n(\s*\/\/[^\n]*\n)*\s*if \(ch\.isDynamicQuiz\) return/.test(html),
  'checkQuiz() bails out immediately for a checkpoint — mixed weighted/AI-marked scoring never goes through its generic exact-match grader')
ok(/function renderQuiz\(ch\) \{\s*\n(\s*\/\/[^\n]*\n)*\s*if \(ch\.isDynamicQuiz\) \{ renderCheckpointQuiz\(ch\); return \}/.test(html),
  'renderQuiz() hands checkpoints off to renderCheckpointQuiz() before touching the generic match/judge renderer')
ok(/function finalizeCheckpoint\(/.test(html) && /finalizeCheckpoint[\s\S]{0,1200}checkpointCompleted\(\)/.test(html),
  'finalizeCheckpoint() (the real end of both phase 1-only and phase-2 completions) still resets the tracker via checkpointCompleted()')

// ── A genuine MIX of question formats, not just multiple-choice ───────────
// User-facing requirement: "it should be a mix of all of them" — multiple
// choice, typed free-response, AND a real coding exercise, not one format.
ok(/async function checkCheckpointPhase1\(/.test(html), 'checkCheckpointPhase1() exists (MC + typed, graded together)')
ok(/BFLang\.aiGrade\(\{ question: q\.prompt, modelAnswer: q\.modelAnswer, answer: given \}\)/.test(html),
  'typed checkpoint answers are AI-marked for meaning (BFLang.aiGrade — the same marker used for foreign-language written answers elsewhere), not exact-string matched')
ok(/async function checkCheckpointCode\(/.test(html) && /async function aiGradeCode\(/.test(html),
  'a real coding exercise (checkCheckpointCode()) exists, graded by aiGradeCode() with partial credit per criterion met')
ok(/renderCheckpointCodeTask\(ch, data\.codeTask\)/.test(html),
  'phase 1 only opens the coding exercise when the generated checkpoint actually produced one (codeTask can legitimately be null)')

// ── lib/gemini.ts generates the mix, not just MC ───────────────────────────
{
  const gemini = readFileSync(ROOT + '/lib/gemini.ts', 'utf8')
  ok(/export interface CheckpointMCQuestion/.test(gemini) && /export interface CheckpointTypedQuestion/.test(gemini) && /export interface CheckpointCodeTask/.test(gemini),
    'generateCheckpointQuiz() types cover all 3 formats: mc, typed, codeTask')
  ok(/criteria: array of exactly 3 short, concrete statements that can each be\s*\n\s*checked by reading the student's finished HTML\/CSS\/JS/.test(gemini),
    'the codeTask prompt asks for CHECKABLE criteria (not vague "looks good" ones an AI marker can\'t actually verify from the code)')
}

// ── renderCheckpointQuiz() must escape AI-generated text the same way the
// generic renderQuiz() already does — AI-generated prompt/option text
// containing tag-like substrings ("<script>", "<b>") must never become a
// real HTML element and swallow the rest of the UI. Can't exercise
// renderCheckpointCodeTask() the same way (it calls real CodeMirror, which
// doesn't exist outside a browser) — checked by source inspection instead,
// just below.
{
  const rs = html.indexOf('function escapeQuizHtml')
  const re = html.indexOf('// ── Exam integrity tracking')
  const stub = { innerHTML: '' }
  const renderer = new Function('document', 'BFLang', html.slice(rs, re) + '\nreturn renderCheckpointQuiz')(
    { getElementById: () => stub }, { get: () => 'en', onChange() {} })
  const dangerousCh = {
    id: 'checkpoint1',
    checkpointData: {
      mc: [{ kind: 'mc', prompt: 'What does <script>alert(1)</script> do?', options: ['<b>bold</b>', 'Nothing', 'Crashes it', '<img src=x>'], answer: 'Nothing' }],
      typed: [{ kind: 'typed', prompt: 'Explain </select><script>alert(2)</script>', modelAnswer: 'n/a' }],
      codeTask: { taskPrompt: 'irrelevant here', criteria: ['a'] },
    },
  }
  renderer(dangerousCh)
  const ownTags = new Set(['div', 'span', 'select', 'option', 'input', 'button'])
  const stray = [...stub.innerHTML.matchAll(/<\/?([a-zA-Z!][\w-]*)/g)].map(m => m[1].toLowerCase()).filter(t => !ownTags.has(t))
  ok(stray.length === 0, 'renderCheckpointQuiz() escapes AI-generated MC/typed prompt+option text — a "<script>"/"<b>" in a question never becomes a real tag')
}
{
  const body = html.slice(html.indexOf('function renderCheckpointCodeTask('), html.indexOf('function _cpqSwitchTab'))
  ok(/escapeQuizHtml\(task\.taskPrompt\)/.test(body) && /escapeQuizHtml\(h\)/.test(body),
    'renderCheckpointCodeTask() escapes the AI-generated taskPrompt and each hint the same way (checked by source inspection — it calls real CodeMirror, which can\'t run in this Node test harness)')
}

// ── The checkpoint pacing status is now visible on the map (real user
// request: being completely invisible until due made it feel like it
// didn't exist) — one synthetic node, not all 24 real slots.
{
  const body = html.slice(html.indexOf('function showJourney'), html.indexOf('function showJourney') + 4100)
  ok(/id: 'checkpoint-status'/.test(body), 'showJourney() builds a single synthetic checkpoint-status map node')
  ok(/forceUnlock: true/.test(body), 'the status node is force-unlocked — it must never show 🔒 just because of normal linear progress')
  ok(/if \(_ckState\.dueSlotId\) selectChallenge\(STAGE_INDEX\[_ckState\.dueSlotId\]\)/.test(body),
    'clicking it while a checkpoint IS due opens that real checkpoint')
  ok(/else if \(typeof showToast === 'function'\) showToast\(/.test(body),
    'clicking it while NOT due shows an explanatory toast instead of silently doing nothing (or opening something wrong)')
}
{
  const qm = readFileSync(ROOT + '/public/js/quest-map.js', 'utf8')
  ok(/isRealStage = \(s\) => !\(s\.id && \(s\.id\.indexOf\('lesson-'\) === 0 \|\| s\.id === 'checkpoint-status'\)\)/.test(qm),
    'quest-map.js excludes checkpoint-status from progress-position math — otherwise, being permanently !done, it would hijack the real "Continue" button/auto-scroll forever once reached')
}

console.log(`\n${pass} passed, ${fail} failed.`)
if (fail > 0) process.exit(1)
