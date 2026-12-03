/**
 * POST /api/grade8/checkpoint — generates one real, graded checkpoint for
 * Grade 8's session-pacing feature: a mix of multiple-choice, typed
 * free-response, and one real coding exercise.
 *
 * See public/lessons/grade8.html's checkpoint tracker for the full picture:
 * every ~2 sessions of genuinely active time, a student must complete one
 * of these before they can open anything else. The content is built from
 * whatever stages they actually just covered (recentStageNames), so the
 * checkpoint reviews real recent content instead of being generic.
 *
 * Auth-gated like every other AI-generation route (security review,
 * 2026-11-29) — this calls a paid LLM API, so it must never be reachable
 * by an unauthenticated caller.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generateCheckpointQuiz } from '@/lib/gemini'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { recentStageNames?: unknown } = {}
  try { body = await request.json() } catch { /* empty body is fine — falls back to generic topics */ }

  const recentStageNames = Array.isArray(body.recentStageNames)
    ? body.recentStageNames.filter((n): n is string => typeof n === 'string').slice(0, 12)
    : []

  try {
    const quiz = await generateCheckpointQuiz(recentStageNames)
    return NextResponse.json(quiz)
  } catch (err: unknown) {
    console.error('[/api/grade8/checkpoint]', err)
    return NextResponse.json(
      { error: (err as Error)?.message ?? 'Checkpoint generation failed', mc: [], typed: [], codeTask: null },
      { status: 500 }
    )
  }
}
