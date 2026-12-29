// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { createContactStore } from './contact-store'

const database = new PGlite()
const store = createContactStore(async <T>(statement: string, parameters: string[]) =>
  (await database.query<T>(statement, parameters)).rows)
const inquiry = {
  name: 'Synthetic Tester',
  email: 'synthetic@example.test',
  companySize: '1-10' as const,
  pillar: 'AI automation' as const,
  budget: '5-15k' as const,
  message: 'Example only',
}

beforeAll(async () => {
  await database.exec(await readFile(new URL('../../db/contact-inquiries.sql', import.meta.url), 'utf8'))
})
beforeEach(async () => { await database.exec('DELETE FROM contact_inquiries') })
afterAll(async () => { await database.close() })

describe('durable contact store (real PostgreSQL SQL via embedded PGlite)', () => {
  it('stores the entire payload and independently created inquiries', async () => {
    const id = randomUUID()
    const saved = await store.save(id, inquiry)
    expect(saved).toMatchObject({ ...inquiry, id, attempts: 0, deliveryStatus: 'pending' })
    expect(saved?.submittedAt).toMatch(/Z$/)
    await store.save(randomUUID(), { ...inquiry, name: 'Second' })
    expect(await store.list()).toHaveLength(2)
  })

  it('is idempotent on replay and rejects a different payload under the same key', async () => {
    const id = randomUUID()
    const [a, b] = await Promise.all([store.save(id, inquiry), store.save(id, inquiry)])
    expect(a).toEqual(b)
    expect(await store.save(id, { ...inquiry, message: 'Different' })).toBeNull()
    expect(await store.list()).toHaveLength(1)
  })

  it('atomically claims, persists a failed delivery, and allows explicit retry', async () => {
    const id = randomUUID()
    await store.save(id, inquiry)
    const claims = await Promise.all([store.claim(id), store.claim(id)])
    expect(claims.filter(Boolean)).toHaveLength(1)
    const first = claims.find(Boolean)!
    expect(await store.finish(id, first.leaseId, false)).toBe(true)
    expect((await store.list())[0]).toMatchObject({ deliveryStatus: 'pending', attempts: 1 })
    const retry = (await store.claim(id))!
    expect(await store.finish(id, retry.leaseId, true)).toBe(true)
    expect((await store.list())[0]).toMatchObject({ deliveryStatus: 'delivered', attempts: 2 })
    expect(await store.claim(id)).toBeNull()
  })

  it('recovers an expired lease without allowing the stale worker to overwrite it', async () => {
    const id = randomUUID()
    await store.save(id, inquiry)
    const claim = (await store.claim(id))!
    await database.query("UPDATE contact_inquiries SET lease_until = now() - interval '1 second' WHERE id = $1", [id])
    const next = (await store.claim(id))!
    expect(next.leaseId).not.toBe(claim.leaseId)
    expect(await store.finish(id, claim.leaseId, true)).toBe(false)
    expect(await store.finish(id, next.leaseId, false)).toBe(true)
    expect((await store.list())[0].deliveryStatus).toBe('pending')
  })
})
