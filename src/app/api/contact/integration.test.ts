// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import type { createContactStore } from '@/lib/contact-store'

const state = vi.hoisted(() => ({ store: null as ReturnType<typeof createContactStore> | null, deliver: vi.fn() }))
vi.mock('@/lib/contact-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/contact-store')>()
  return { ...actual, getContactStore: () => state.store! }
})
vi.mock('@/lib/notifications', () => ({ deliverContactNotification: state.deliver }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: () => ({ ok: true }) }))
import { createContactStore as makeStore } from '@/lib/contact-store'
import { POST as submit } from './route'
import { POST as retry } from '../notifications/route'

const db = new PGlite()
beforeAll(async () => {
  await db.exec(await readFile(new URL('../../../../db/contact-inquiries.sql', import.meta.url), 'utf8'))
  state.store = makeStore(async <T>(statement: string, parameters: string[]) =>
    (await db.query<T>(statement, parameters)).rows)
})
afterAll(async () => { vi.unstubAllEnvs(); await db.close() })

describe('isolated contact intake and recovery', () => {
  it('durably accepts a synthetic inquiry despite provider failure, then recovers through admin retry', async () => {
    vi.stubEnv('ADMIN_TOKEN', 'synthetic-only')
    state.deliver.mockResolvedValue(false)
    const id = randomUUID()
    const body = { name: 'Fictitious Test', email: 'test@example.test',
      companySize: '1-10', pillar: 'AI automation', budget: '5-15k', message: 'Example only' }
    const request = () => new NextRequest('https://localhost/api/contact', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': id }, body: JSON.stringify(body),
    })
    expect((await submit(request())).status).toBe(200)
    expect(await state.store!.list()).toEqual([expect.objectContaining({ ...body, id, deliveryStatus: 'pending', attempts: 1 })])
    state.deliver.mockResolvedValue(true)
    const retryRequest = new NextRequest('https://localhost/api/notifications', {
      method: 'POST', headers: { Authorization: 'Bearer synthetic-only', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    expect(await (await retry(retryRequest)).json()).toEqual({ status: 'delivered' })
    expect(await state.store!.list()).toEqual([expect.objectContaining({ ...body, id, deliveryStatus: 'delivered', attempts: 2 })])
    expect((await submit(request())).status).toBe(200)
    expect(await state.store!.list()).toHaveLength(1)
    expect(state.deliver).toHaveBeenCalledTimes(2)
  })
})
