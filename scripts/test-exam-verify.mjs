// Verifies the Grade 8 exam's server-side re-check (lib/grade8-exam-verify.ts)
// actually produces the right verdict — this is a real security control
// (closes the "replay the save POST with passed:true and no real code" hole
// via DevTools), so it gets a real test, not just "it compiles."
//
// Launches a real headless Chromium per case (see lib/grade8-exam-verify.ts),
// so this is slower than the rest of the suite — expected for genuinely
// re-running the browser-based check it's meant to replace trusting blindly.
import { readFileSync } from 'fs'
import { verifyExamRecipe } from '../lib/grade8-exam-verify.ts'

let pass = 0, fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('✓ ' + m) } else { fail++; console.log('✗ ' + m) } }

// Source-level tripwire: the API route must actually CALL this for a real
// exam submission — a passing functional suite below means nothing if
// route.ts stopped wiring it in.
{
  const src = readFileSync('c:/Users/user/Downloads/ICT website/app/api/lesson-saves/route.ts', 'utf8')
  ok(src.includes("challengeId === 'examRecipe' && saveData?.submitted === true"),
    'route.ts only re-verifies a REAL exam submission, not every practice Run/autosave')
  ok(src.includes('verifyExamRecipe'), 'route.ts actually imports/calls verifyExamRecipe')
  ok(/passed = verdict\.passed/.test(src) && /xpEarned = verdict\.xpEarned/.test(src),
    "route.ts overrides the client's own passed/xpEarned with the server verdict, not just logging it")
}

const EMPTY = await verifyExamRecipe('', '', '')
ok(EMPTY.passed === false && EMPTY.stars === 0, 'an empty submission fails — not an automatic pass')

const FAKE = await verifyExamRecipe('<p>I am lying about having built this</p>', '', '')
ok(FAKE.passed === false, 'a DevTools-style fake claim with no real markup is rejected regardless of what the client said')

const MINIMAL = await verifyExamRecipe(`
  <div>content</div>
  <ol><li>Step one</li></ol>
  <ul><li>Flour</li></ul>
  <a href="https://example.com">link</a>
  <img src="x.png" alt="cookie">
`, '', '')
ok(MINIMAL.passed === true && MINIMAL.stars === 1 && MINIMAL.xpEarned === 40,
  'the 5 required basics, nothing else, genuinely passes at 1 star / 40 XP')

const FULL = await verifyExamRecipe(`
  <header><h1>Cookies</h1></header>
  <h2>s</h2><h3>s</h3><h4>s</h4>
  <div>content</div>
  <ol><li>Step one</li></ol>
  <ul><li>Flour</li></ul>
  <a href="https://example.com">link</a>
  <img src="x.png" alt="cookie">
`, `
  header { background-color: #D32F2F; }
  div { background-color: #F8BBD0; }
  a { background-color: #2E7D32; padding-top: 10px; display: inline-block; }
`, '')
ok(FULL.passed === true && FULL.stars === 3 && FULL.xpEarned === 100,
  'full polish (header/div color, all 4 heading levels, a styled link) genuinely earns 3 stars / 100 XP')

console.log(`\n${pass} passed, ${fail} failed.`)
if (fail > 0) process.exit(1)
