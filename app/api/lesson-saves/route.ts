// @ts-nocheck
import { NextResponse, type NextRequest } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { sendEmail, examResultEmailHtml } from '@/lib/email'
import { ACHIEVEMENTS } from '@/lib/concepts'

// Default serverless timeout is too tight for a cold-started headless
// Chromium launch (see lib/grade8-exam-verify.ts, used only for a real
// examRecipe submission) — every other call through this route is fast and
// unaffected, this only raises the ceiling.
export const maxDuration = 60

// ── GET /api/lesson-saves?lesson=<key> ───────────────────────────────────────
// Returns all saves for the authenticated student for the given lesson key.
// Called from static lesson pages on page load to restore challenge state.

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const lesson = new URL(request.url).searchParams.get('lesson')
  if (!lesson) return NextResponse.json({ error: 'lesson param required' }, { status: 400 })

  const { data: saves, error } = await supabase
    .from('lesson_saves')
    .select('challenge_idx, challenge_id, passed, code, save_data, xp_earned, saved_at')
    .eq('student_id', user.id)
    .eq('lesson_key', lesson)

  if (error) {
    console.error('[lesson-saves GET]', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ saves: saves ?? [] })
}

// Notifies a student and their teacher of a real exam result. Runs as the
// student's own session (RLS: notifications.send_notifications requires
// created_by = auth.uid()), so it can insert a row for the teacher too —
// same "write your own thing, targeted at someone else" pattern as
// class_join_requests.
async function notifyExamResult(
  supabase: any,
  studentId: string,
  lesson: string,
  challengeId: string,
  passed: boolean,
  stars: number,
) {
  const { data: profile } = await supabase.from('profiles').select('name, email').eq('id', studentId).single()
  const studentName = profile?.name ?? 'A student'
  const studentEmail = profile?.email ?? ''

  const resultWord = passed ? 'passed' : 'did not pass'
  const examLabel = `${lesson} exam`
  const starLine = passed ? ` — ${stars} star${stars === 1 ? '' : 's'} (${'⭐'.repeat(stars)}${'☆'.repeat(Math.max(0, 3 - stars))})` : ''

  await supabase.from('notifications').insert({
    user_id: studentId,
    created_by: studentId,
    type: 'exam_result',
    title: passed ? 'Exam passed' : 'Exam submitted',
    body: passed
      ? `You passed the ${examLabel}${starLine}. Nice work!`
      : `You submitted the ${examLabel} but it didn't pass yet — you can try again.`,
    data: { lesson, challengeId, passed, stars },
  })

  // Award the "Recipe Master" badge on a real pass — see the comment on
  // this achievement in lib/concepts.ts for why it's awarded directly here
  // instead of through the mastery-based checkNewAchievements() every other
  // achievement goes through (the hands-on web track isn't part of that
  // system at all). Admin client: this write doesn't depend on the
  // student's own RLS grants, same reasoning as the teacher email lookup
  // below.
  if (passed) {
    const admin = await createAdminClient()
    const { data: already } = await admin
      .from('user_achievements')
      .select('achievement_id')
      .eq('student_id', studentId)
      .eq('achievement_id', 'grade8-exam')
      .maybeSingle()
    if (!already) {
      const badge = ACHIEVEMENTS.find(a => a.id === 'grade8-exam')
      await admin.from('user_achievements').insert({
        student_id: studentId,
        achievement_id: 'grade8-exam',
        unlocked_at: new Date().toISOString(),
        xp_earned: badge?.xp ?? 0,
      })
      if (badge?.xp) {
        const { data: p } = await admin.from('profiles').select('xp').eq('id', studentId).single()
        if (p) await admin.from('profiles').update({ xp: p.xp + badge.xp }).eq('id', studentId)
      }
    }
  }

  // Find this student's teacher(s) via their class membership.
  const { data: memberships } = await supabase
    .from('class_members')
    .select('class_id')
    .eq('student_id', studentId)

  const classIds = (memberships ?? []).map((m: { class_id: string }) => m.class_id)
  if (!classIds.length) return

  const { data: classes } = await supabase
    .from('classes')
    .select('teacher_id')
    .in('id', classIds)

  const teacherIds = [...new Set((classes ?? []).map((c: { teacher_id: string }) => c.teacher_id))]

  // Teacher emails need the admin client — the student's own RLS-scoped
  // session can't read another user's email address, even just to mail
  // them (notifications themselves don't need this: that insert only
  // writes a user_id, it never reads the teacher's row).
  const admin = await createAdminClient()
  const { data: teacherProfiles } = await admin.from('profiles').select('id, name, email').in('id', teacherIds)
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

  for (const teacherId of teacherIds) {
    await supabase.from('notifications').insert({
      user_id: teacherId,
      created_by: studentId,
      type: 'exam_result',
      title: 'Student exam result',
      body: `${studentName} ${resultWord} the ${examLabel}${starLine}.`,
      data: { lesson, challengeId, passed, stars, studentId, studentName },
    })

    const teacher = (teacherProfiles ?? []).find((t: { id: string }) => t.id === teacherId)
    if (teacher?.email) {
      await sendEmail({
        to:      teacher.email,
        subject: `${passed ? '🎯' : '📝'} ${studentName} ${resultWord} the ${lesson} exam`,
        html:    examResultEmailHtml({
          teacherName:  teacher.name ?? 'there',
          studentName,
          studentEmail,
          examLabel,
          passed,
          stars,
          dashboardUrl: `${appUrl}/teacher/dashboard`,
        }),
      })
    }
  }
}

// ── POST /api/lesson-saves ────────────────────────────────────────────────────
// Writes a save record. Called when a student passes a challenge or when the
// workspace is autosaved.
//
// Body fields:
//   lesson        string   lesson key, e.g. 'grade7'
//   challengeIdx  number?  legacy 0-based challenge index, or -1 for workspace
//                          autosave. Still required (kept for back-compat with
//                          any caller that hasn't migrated) — pass -1 when only
//                          challengeId identifies a real challenge.
//   challengeId   string?  stable per-challenge id (e.g. 'g1s1') — preferred
//                          over challengeIdx for real challenge saves. Progress
//                          keyed by id survives challenges being inserted
//                          anywhere in a lesson's list; index-keyed progress
//                          does not (see supabase/lesson_saves_challenge_id.sql).
//   passed        boolean  true if the challenge was completed this call
//   code          string?  student code/pseudocode text
//   saveData      object?  arbitrary JSON (blockly XML, pixel art grid, etc.)
//   xpEarned      number?  XP to award on the student's FIRST pass of this challenge

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: any
  try { body = await request.json() } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const { lesson, challengeIdx, challengeId = null, code, saveData } = body
  let { passed, xpEarned = 0 } = body

  if (!lesson || challengeIdx === undefined) {
    return NextResponse.json({ error: 'lesson and challengeIdx required' }, { status: 400 })
  }

  // Security review (2026-12-03): a REAL exam submission (saveData.submitted
  // === true) used to trust whatever passed/xpEarned/saveData.stars the
  // CLIENT sent — any student could open DevTools, replay this exact POST
  // with passed:true and no real code, and get a fake exam pass + a real
  // notification to their teacher. For this one exam (the only exam with
  // real grading stakes today), independently re-run the exact same check
  // in a real headless browser server-side and use ITS verdict instead —
  // the client's own passed/xpEarned/stars are now only ever a hint.
  if (lesson === 'grade8' && challengeId === 'examRecipe' && saveData?.submitted === true) {
    let parsedCode: { html?: string; css?: string; js?: string } = {}
    try { parsedCode = JSON.parse(code || '{}') } catch { /* leave empty — verifies as a fail below */ }
    const { verifyExamRecipe } = await import('@/lib/grade8-exam-verify')
    const verdict = await verifyExamRecipe(parsedCode.html ?? '', parsedCode.css ?? '', parsedCode.js ?? '')
    passed = verdict.passed
    xpEarned = verdict.xpEarned
    saveData.stars = verdict.stars
    if (verdict.error) console.error('[lesson-saves POST] examRecipe server-side verify error:', verdict.error)
  }

  // ID-keyed real-challenge row: select-then-write instead of upsert(), since
  // the (student_id, lesson_key, challenge_id) uniqueness is a partial index
  // (challenge_id IS NOT NULL) and supabase-js's upsert() onConflict can't
  // express that partial predicate as a conflict target.
  if (challengeId) {
    const { data: existingRow } = await supabase
      .from('lesson_saves')
      .select('id, passed, xp_earned')
      .eq('student_id', user.id)
      .eq('lesson_key', lesson)
      .eq('challenge_id', challengeId)
      .maybeSingle()

    const shouldAwardXp = passed && xpEarned > 0 && !existingRow?.passed

    const row = {
      student_id:    user.id,
      lesson_key:    lesson,
      challenge_idx: null,
      challenge_id:  challengeId,
      // `passed` is monotonic — a stage that was already passed must stay
      // passed. This save call is also used for plain code-draft autosaves
      // (passed left false, or the current unsolved state) so a student who
      // reopens an already-completed stage and keeps tinkering doesn't
      // silently un-complete it the next time they press Run.
      passed:        !!passed || !!existingRow?.passed,
      code:          code   ?? null,
      save_data:     saveData ?? null,
      xp_earned:     Math.max(xpEarned ?? 0, existingRow?.xp_earned ?? 0),
      saved_at:      new Date().toISOString(),
    }

    const { error: writeError } = existingRow
      ? await supabase.from('lesson_saves').update(row).eq('id', existingRow.id)
      : await supabase.from('lesson_saves').insert(row)

    if (writeError) {
      console.error('[lesson-saves POST] id-keyed write:', writeError)
      return NextResponse.json({ error: writeError.message }, { status: 500 })
    }

    if (shouldAwardXp) {
      const { data: profile } = await supabase.from('profiles').select('xp').eq('id', user.id).single()
      if (profile) await supabase.from('profiles').update({ xp: profile.xp + xpEarned }).eq('id', user.id)
    }

    // Only a genuine ✓ Submit Exam click notifies anyone — saveData.submitted
    // is set ONLY by that one save (see grade8.html's submitExam()); the
    // practice ▶ Run autosave and the periodic 20s autosave both write the
    // same isExam-shaped saveData (tabSwitches etc., still used by
    // grade-progress.ts to find exam attempts) but never submitted:true, so
    // they never re-trigger this notification.
    if (saveData && saveData.submitted === true) {
      await notifyExamResult(supabase, user.id, lesson, challengeId, !!passed, Number(saveData.stars) || 0)
    }

    return NextResponse.json({ ok: true, xpAwarded: shouldAwardXp ? xpEarned : 0 })
  }

  // ── Legacy index-keyed path (workspace autosave, challenge_idx = -1, and
  // any caller that hasn't migrated to challengeId yet) ────────────────────
  let shouldAwardXp = false
  let existing: { passed: boolean; xp_earned: number } | null = null
  if (challengeIdx >= 0) {
    const { data } = await supabase
      .from('lesson_saves')
      .select('passed, xp_earned')
      .eq('student_id', user.id)
      .eq('lesson_key', lesson)
      .eq('challenge_idx', challengeIdx)
      .maybeSingle()
    existing = data
    shouldAwardXp = !!passed && xpEarned > 0 && !existing?.passed   // only award if not previously passed
  }

  const { error: upsertError } = await supabase
    .from('lesson_saves')
    .upsert(
      {
        student_id:    user.id,
        lesson_key:    lesson,
        challenge_idx: challengeIdx,
        // Same monotonic rule as the id-keyed path above — a code-draft
        // autosave on an already-passed challenge must not un-complete it.
        passed:        !!passed || !!existing?.passed,
        code:          code   ?? null,
        save_data:     saveData ?? null,
        xp_earned:     Math.max(xpEarned ?? 0, existing?.xp_earned ?? 0),
        saved_at:      new Date().toISOString(),
      },
      { onConflict: 'student_id,lesson_key,challenge_idx' }
    )

  if (upsertError) {
    console.error('[lesson-saves POST] upsert:', upsertError)
    return NextResponse.json({ error: upsertError.message }, { status: 500 })
  }

  if (shouldAwardXp) {
    const { data: profile } = await supabase.from('profiles').select('xp').eq('id', user.id).single()
    if (profile) await supabase.from('profiles').update({ xp: profile.xp + xpEarned }).eq('id', user.id)
  }

  return NextResponse.json({ ok: true, xpAwarded: shouldAwardXp ? xpEarned : 0 })
}
