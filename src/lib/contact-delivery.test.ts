import { beforeEach, describe, expect, it, vi } from 'vitest'

const { claim, finish, deliver } = vi.hoisted(() => ({
  claim: vi.fn(), finish: vi.fn(), deliver: vi.fn(),
}))
vi.mock('@/lib/contact-store', () => ({ getContactStore: () => ({ claim, finish }) }))
vi.mock('@/lib/notifications', () => ({ deliverContactNotification: deliver }))
import { attemptContactDelivery } from './contact-delivery'

const id = '8d020530-45ec-48fe-9d36-4af4c1174572'
const inquiry = { id, name: 'Synthetic name', email: 'test@example.test',
  companySize: '1-10', pillar: 'AI automation', budget: '5-15k',
  submittedAt: '2026-12-29T09:00:00.000Z', message: 'Synthetic message' }

beforeEach(() => {
  vi.resetAllMocks()
  claim.mockResolvedValue({ inquiry, leaseId: 'lease' })
  finish.mockResolvedValue(true)
})

describe('contact notification delivery', () => {
  it('marks confirmed notification delivered and preserves qualifiers', async () => {
    deliver.mockResolvedValue(true)
    expect(await attemptContactDelivery(id)).toBe('delivered')
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({
      inquiryId: id, message: expect.stringContaining('Company size: 1-10 | Pillar: AI automation | Budget: 5-15k'),
    }))
    expect(finish).toHaveBeenCalledWith(id, 'lease', true)
  })
  it('records failure as pending and does not log customer text', async () => {
    deliver.mockResolvedValue(false)
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      expect(await attemptContactDelivery(id)).toBe('pending')
      expect(finish).toHaveBeenCalledWith(id, 'lease', false)
      expect(log).toHaveBeenCalledWith('[contact]', id, 'pending')
      expect(JSON.stringify(log.mock.calls)).not.toContain('Synthetic')
    } finally { log.mockRestore() }
  })
  it('keeps state pending after unexpected notification rejection', async () => {
    deliver.mockRejectedValue(new Error('sensitive provider error'))
    expect(await attemptContactDelivery(id)).toBe('pending')
    expect(finish).toHaveBeenCalledWith(id, 'lease', false)
  })
  it('does not send if already delivered or claimed', async () => {
    claim.mockResolvedValue(null)
    expect(await attemptContactDelivery(id)).toBe('not-claimed')
    expect(deliver).not.toHaveBeenCalled()
  })
})
