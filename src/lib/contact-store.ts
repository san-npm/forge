import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import type { ContactPayload } from '@/lib/schema'

export type ContactInquiry = ContactPayload & {
  id: string
  submittedAt: string
  deliveryStatus: 'pending' | 'delivered'
  attempts: number
}

type Row = {
  id: string
  payload: ContactPayload
  submittedAt: string
  deliveryStatus: ContactInquiry['deliveryStatus']
  attempts: number
}
type Query = <T>(statement: string, parameters: string[]) => Promise<T[]>
const FIELDS = `id, payload, to_char(submitted_at AT TIME ZONE 'UTC',
  'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "submittedAt",
  delivery_status AS "deliveryStatus", attempts`
const fromRow = (row: Row): ContactInquiry => ({
  ...row.payload,
  id: row.id,
  submittedAt: row.submittedAt,
  deliveryStatus: row.deliveryStatus,
  attempts: row.attempts,
})

export function createContactStore(query: Query) {
  return {
    async save(id: string, payload: ContactPayload): Promise<ContactInquiry | null> {
      // The client may retry after a network error. The unique ID protects
      // concurrent requests; reject attempts to reuse that ID for other data.
      const json = JSON.stringify(payload)
      await query('INSERT INTO contact_inquiries (id, payload) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING', [id, json])
      const [row] = await query<Row>(`SELECT ${FIELDS} FROM contact_inquiries WHERE id = $1 AND payload = $2::jsonb`, [id, json])
      return row ? fromRow(row) : null
    },
    async claim(id: string): Promise<{ inquiry: ContactInquiry; leaseId: string } | null> {
      const leaseId = randomUUID()
      const [row] = await query<Row>(`UPDATE contact_inquiries SET lease_id = $2,
        lease_until = now() + interval '60 seconds', attempts = attempts + 1
        WHERE id = $1 AND delivery_status = 'pending'
          AND (lease_until IS NULL OR lease_until < now())
        RETURNING ${FIELDS}`, [id, leaseId])
      return row ? { inquiry: fromRow(row), leaseId } : null
    },
    async finish(id: string, leaseId: string, delivered: boolean): Promise<boolean> {
      const rows = await query<{ id: string }>(`UPDATE contact_inquiries SET
        delivery_status = $3, delivered_at = CASE WHEN $3 = 'delivered' THEN now() ELSE NULL END,
        lease_id = NULL, lease_until = NULL
        WHERE id = $1 AND lease_id = $2
        RETURNING id`, [id, leaseId, delivered ? 'delivered' : 'pending'])
      return rows.length === 1
    },
    async list(): Promise<ContactInquiry[]> {
      return (await query<Row>(`SELECT ${FIELDS} FROM contact_inquiries ORDER BY submitted_at DESC`, [])).map(fromRow)
    },
  }
}

let client: ReturnType<typeof postgres> | undefined
export function getContactStore() {
  const url = process.env.CONTACT_DATABASE_URL
  if (!url) throw new Error('Contact storage is not configured')
  // Lazy construction: builds do not need database credentials. Use the
  // provider's pooled TLS connection URL in serverless environments.
  client ??= postgres(url, { max: 1, connect_timeout: 5, idle_timeout: 20, queue_timeout: 4, query_timeout: 6, cancel_timeout: 1, prepare: false, ssl: { rejectUnauthorized: true }, connection: { statement_timeout: 5000 } })
  return createContactStore(async <T>(statement: string, parameters: string[]) => {
    return await client!.unsafe<T[]>(statement, parameters)
  })
}
