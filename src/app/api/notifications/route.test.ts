import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { list, retry } = vi.hoisted(() => ({ list: vi.fn(), retry: vi.fn() }))
vi.mock('@/lib/contact-store', () => ({ getContactStore: () => ({ list }) }))
vi.mock('@/lib/contact-delivery', () => ({ attemptContactDelivery: retry }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: () => ({ ok: true }) }))
vi.mock('fs', () => {
  const promises = { readFile: vi.fn().mockResolvedValue('[]') }
  return { promises, default: { promises } }
})
import { GET, POST } from './route'

const id = '8d020530-45ec-48fe-9d36-4af4c1174572'
function request(method: 'GET' | 'POST', token?: string, body?: unknown) {
  return new NextRequest('https://localhost/api/notifications', {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ADMIN_TOKEN', 'synthetic-admin-token')
  list.mockResolvedValue([{ id, email: 'synthetic@example.test', submittedAt: '2026-12-29T00:00:00Z', deliveryStatus: 'pending', attempts: 1 }])
  retry.mockResolvedValue('delivered')
})
afterEach(() => vi.unstubAllEnvs())

describe('private contact inbox and retry', () => {
  it('rejects unauthorized read and retry without querying storage', async () => {
    expect((await GET(request('GET'))).status).toBe(401)
    expect((await POST(request('POST', 'incorrect', { id }))).status).toBe(401)
    expect(list).not.toHaveBeenCalled()
    expect(retry).not.toHaveBeenCalled()
  })
  it('reads stored inquiries only with a valid token and prevents caching', async () => {
    const res = await GET(request('GET', 'synthetic-admin-token'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await res.json()).contacts[0]).toMatchObject({ id, deliveryStatus: 'pending', attempts: 1 })
  })
  it('does not silently report an empty inbox when database fails', async () => {
    list.mockRejectedValueOnce(new Error('database unavailable'))
    expect((await GET(request('GET', 'synthetic-admin-token'))).status).toBe(503)
  })
  it('retries the specified contact only after authenticating', async () => {
    const res = await POST(request('POST', 'synthetic-admin-token', { id }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'delivered' })
    expect(retry).toHaveBeenCalledWith(id)
  })
  it('rejects malformed retries', async () => {
    expect((await POST(request('POST', 'synthetic-admin-token', { id: 'invalid' }))).status).toBe(400)
    expect(retry).not.toHaveBeenCalled()
  })
})
