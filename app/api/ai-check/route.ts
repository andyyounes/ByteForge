import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// POST /api/ai-check
// Proxies a Groq chat-completion request server-side so the API key
// never appears in browser code. Called by static lesson pages.
export async function POST(req: NextRequest) {
  // Security review (2026-11-29): this forwarded the ENTIRE request body
  // unvalidated straight to Groq with the server's own key attached — a
  // fully open, unauthenticated, unrestricted proxy to a paid LLM API
  // (any model, any token limit Groq allows). Every legitimate caller is a
  // logged-in student/teacher on an app page.
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const key = process.env.GROQ_API_KEY
  if (!key) {
    return NextResponse.json({ error: 'GROQ_API_KEY not configured' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify(body),
    })

    const data = await groqRes.json()
    return NextResponse.json(data, { status: groqRes.status })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
