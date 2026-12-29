import { NextRequest, NextResponse } from 'next/server'
import { safeCompare } from '@/lib/safeCompare'
import { rateLimit } from '@/lib/rateLimit'
import { getContactStore } from '@/lib/contact-store'
import { attemptContactDelivery } from '@/lib/contact-delivery'
import { promises as fs } from 'fs'
import path from 'path'

export const maxDuration = 30

const CONTACTS_FILE = path.join(process.cwd(), 'data', 'contacts.json')
const NEWSLETTER_FILE = path.join(process.cwd(), 'data', 'newsletter.json')

const privateJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

function authorized(req: NextRequest): boolean {
  const expected = process.env.ADMIN_TOKEN
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  return !!expected && !!token && Buffer.byteLength(token) === Buffer.byteLength(expected) && safeCompare(token, expected)
}

async function readJson<T>(filePath: string): Promise<T[]> {
  try {
    const data = await fs.readFile(filePath, 'utf-8')
    return JSON.parse(data)
  } catch {
    return []
  }
}

export async function GET(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const { ok } = rateLimit(ip, { limit: 10, windowMs: 60_000 })
  if (!ok) {
    return privateJson({ error: 'Too many requests' }, 429)
  }

  if (!authorized(req)) return privateJson({ error: 'Unauthorized' }, 401)

  let durableContacts
  try {
    durableContacts = await getContactStore().list()
  } catch {
    return privateJson({ error: 'Contact storage unavailable' }, 503)
  }
  // Old local/self-hosted records remain visible when present. New contacts
  // are always read from the database, never from an ephemeral file.
  const [legacyContacts, subscribers] = await Promise.all([
    readJson<{ name: string; email: string; phone?: string; message?: string; submittedAt: string }>(CONTACTS_FILE),
    readJson<{ email: string; subscribedAt: string }>(NEWSLETTER_FILE),
  ])
  const contacts = [...durableContacts, ...legacyContacts]

  // Sort both by date descending (most recent first)
  contacts.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
  subscribers.sort((a, b) => new Date(b.subscribedAt).getTime() - new Date(a.subscribedAt).getTime())

  return privateJson({
    contacts,
    subscribers,
    summary: {
      totalContacts: contacts.length,
      totalSubscribers: subscribers.length,
    },
  })
}

// Retrying is an explicit, authenticated action, and only pending contacts
// can be claimed. Successful notifications are not intentionally sent twice.
export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!rateLimit(ip, { limit: 10, windowMs: 60_000 }).ok) return privateJson({ error: 'Too many requests' }, 429)
  if (!authorized(req)) return privateJson({ error: 'Unauthorized' }, 401)

  let body: unknown
  try { body = await req.json() } catch { return privateJson({ error: 'Invalid request' }, 400) }
  const id = (body && typeof body === 'object' && 'id' in body) ? body.id : undefined
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return privateJson({ error: 'Invalid request' }, 400)
  }
  try {
    const status = await attemptContactDelivery(id)
    return privateJson({ status })
  } catch {
    console.error('[contact]', id, 'retry unavailable')
    return privateJson({ error: 'Retry temporarily unavailable' }, 503)
  }
}
