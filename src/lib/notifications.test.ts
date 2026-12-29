import { afterEach, describe, expect, it, vi } from 'vitest'

const payload = {
  type: 'new_contact' as const,
  inquiryId: '8d020530-45ec-48fe-9d36-4af4c1174572',
  name: 'Synthetic', email: 'synthetic@example.test', message: 'Synthetic only', timestamp: '2026-12-29T00:00:00Z',
}

async function setup(webhook = true, telegram = true) {
  vi.resetModules()
  vi.stubEnv('NOTIFICATION_WEBHOOK_URL', webhook ? 'https://webhook.example.test' : '')
  vi.stubEnv('TELEGRAM_BOT_TOKEN', telegram ? 'test-token' : '')
  vi.stubEnv('TELEGRAM_CHAT_ID', telegram ? 'test-chat' : '')
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const { deliverContactNotification } = await import('./notifications')
  return { deliverContactNotification, fetchMock }
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('provider responses', () => {
  it('rejects HTTP failure from both providers', async () => {
    const { deliverContactNotification, fetchMock } = await setup()
    fetchMock.mockResolvedValue(new Response('', { status: 500 }))
    expect(await deliverContactNotification(payload)).toBe(false)
  })
  it('checks Telegram application status even for HTTP 200', async () => {
    const { deliverContactNotification, fetchMock } = await setup(false, true)
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 200 }))
    expect(await deliverContactNotification(payload)).toBe(false)
  })
  it('confirms delivery when one configured sink succeeds', async () => {
    const { deliverContactNotification, fetchMock } = await setup()
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    expect(await deliverContactNotification(payload)).toBe(true)
  })
  it('reports pending without providers', async () => {
    const { deliverContactNotification, fetchMock } = await setup(false, false)
    expect(await deliverContactNotification(payload)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
