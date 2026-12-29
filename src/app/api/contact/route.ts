import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { getContactStore } from '@/lib/contact-store'
import { attemptContactDelivery } from '@/lib/contact-delivery'
import { rateLimit } from '@/lib/rateLimit'
import { ContactPayloadSchema } from '@/lib/schema'

export const maxDuration = 30

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const { ok } = rateLimit(ip, { limit: 5, windowMs: 60_000 })
  if (!ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Name and email are required' }, { status: 400 })
  }

  const parsed = ContactPayloadSchema.safeParse(body)
  if (!parsed.success) {
    // Provide the same error messages as the salvaged route for parity.
    const issues = parsed.error.issues
    const hasName = issues.some((i) => i.path.includes('name'))
    const hasEmail = issues.some((i) => i.path.includes('email'))
    if (hasName || hasEmail) {
      // Check which field is the problem for the right message
      const emailIssue = issues.find((i) => i.path.includes('email'))
      if (emailIssue && emailIssue.code === 'invalid_string') {
        return NextResponse.json({ error: 'Invalid email format' }, { status: 400 })
      }
      return NextResponse.json({ error: 'Name and email are required' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const requestedId = req.headers.get('idempotency-key')
  if (requestedId && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedId)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const id = requestedId?.toLowerCase() || randomUUID()
  let inquiry
  try {
    inquiry = await getContactStore().save(id, parsed.data)
  } catch {
    console.error('[contact]', id, 'storage unavailable')
    // No false success: only acknowledge once the data has been saved durably.
    return NextResponse.json({ error: 'Contact service temporarily unavailable' }, { status: 503 })
  }
  if (!inquiry) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 409 })
  }

  if (inquiry.deliveryStatus === 'pending') {
    try {
      await attemptContactDelivery(id)
    } catch {
      console.error('[contact]', id, 'delivery pending')
    }
  }

  return NextResponse.json({ success: true })
}
