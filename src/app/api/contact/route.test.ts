import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { save, attemptContactDelivery } = vi.hoisted(() => ({
  save: vi.fn(),
  attemptContactDelivery: vi.fn(),
}))
vi.mock('@/lib/contact-store', () => ({
  getContactStore: () => ({ save }),
}))
vi.mock('@/lib/contact-delivery', () => ({ attemptContactDelivery }))

// Mock rateLimit — default to allowed; individual tests override.
vi.mock('@/lib/rateLimit', () => ({
  rateLimit: vi.fn(() => ({ ok: true, remaining: 4 })),
}));

// Import the route handler + rateLimit mock AFTER mocks are registered.
const { POST } = await import('./route');
const { rateLimit } = await import('@/lib/rateLimit');
const rateLimitMock = vi.mocked(rateLimit);

function makeRequest(body: unknown, key?: string) {
  return new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  });
}

describe('POST /api/contact', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rateLimitMock.mockReturnValue({ ok: true, remaining: 4 });
    save.mockResolvedValue({ deliveryStatus: 'pending' });
    attemptContactDelivery.mockResolvedValue('delivered');
  });

  it('returns 200 for a minimal valid payload', async () => {
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    expect(attemptContactDelivery).toHaveBeenCalledOnce();
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(attemptContactDelivery.mock.invocationCallOrder[0]);
  });

  it('returns 200 for a full payload with all optional fields', async () => {
    const res = await POST(
      makeRequest({
        name: 'Ada',
        email: 'ada@example.com',
        phone: '+352',
        company: 'ACME',
        companySize: '1-10',
        pillar: 'AI automation',
        budget: '5-15k',
        message: 'Build me an agent.',
      }),
    );
    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ companySize: '1-10', pillar: 'AI automation', budget: '5-15k' }));
  });

  it('returns 400 when name is missing', async () => {
    const res = await POST(makeRequest({ email: 'ada@example.com' }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/name and email are required/i);
  });

  it('returns 400 when email is missing', async () => {
    const res = await POST(makeRequest({ name: 'Ada' }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/name and email are required/i);
  });

  it('returns 400 for an invalid email format', async () => {
    const res = await POST(makeRequest({ name: 'Ada', email: 'not-an-email' }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/invalid email format/i);
  });

  it('returns 400 when name exceeds 500 chars', async () => {
    const res = await POST(makeRequest({ name: 'a'.repeat(501), email: 'a@b.co' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 when message exceeds 2000 chars', async () => {
    const res = await POST(makeRequest({ name: 'A', email: 'a@b.co', message: 'm'.repeat(2001) }));
    expect(res.status).toBe(400);
  });

  it('returns 503 without claiming success or notifying when storage fails', async () => {
    save.mockRejectedValueOnce(new Error('database unavailable with sensitive detail'));
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }));
    expect(res.status).toBe(503);
    expect(await res.json()).not.toHaveProperty('success');
    expect(attemptContactDelivery).not.toHaveBeenCalled();
  });

  it('accepts a durably stored inquiry even when notification fails', async () => {
    attemptContactDelivery.mockRejectedValueOnce(new Error('network error'));
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it('does not re-notify a delivered idempotent replay', async () => {
    save.mockResolvedValueOnce({ deliveryStatus: 'delivered' });
    const key = '8d020530-45ec-48fe-9d36-4af4c1174572';
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }, key));
    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledWith(key, { name: 'Ada', email: 'ada@example.com' });
    expect(attemptContactDelivery).not.toHaveBeenCalled();
  });

  it('rejects reusing a key with different data', async () => {
    save.mockResolvedValueOnce(null);
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }, '8d020530-45ec-48fe-9d36-4af4c1174572'));
    expect(res.status).toBe(409);
    expect(attemptContactDelivery).not.toHaveBeenCalled();
  });

  it('rejects invalid key before storing', async () => {
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }, 'not-uuid'));
    expect(res.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limit is exceeded', async () => {
    rateLimitMock.mockReturnValue({ ok: false, remaining: 0 });
    const res = await POST(makeRequest({ name: 'Ada', email: 'ada@example.com' }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toMatch(/too many requests/i);
  });
});
