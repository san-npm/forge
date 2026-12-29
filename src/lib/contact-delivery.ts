import { getContactStore } from '@/lib/contact-store'
import { deliverContactNotification } from '@/lib/notifications'

// A successful provider response is required. Any failure leaves the inquiry
// in the durable inbox; the existing authenticated admin can retry it.
export async function attemptContactDelivery(id: string): Promise<'delivered' | 'pending' | 'not-claimed'> {
  const store = getContactStore()
  const claim = await store.claim(id)
  if (!claim) return 'not-claimed'
  const { inquiry, leaseId } = claim
  const context = [
    inquiry.company && `Company: ${inquiry.company}`,
    inquiry.companySize && `Company size: ${inquiry.companySize}`,
    inquiry.pillar && `Pillar: ${inquiry.pillar}`,
    inquiry.budget && `Budget: ${inquiry.budget}`,
  ].filter(Boolean).join(' | ')
  let delivered = false
  try {
    delivered = await deliverContactNotification({
      type: 'new_contact',
      inquiryId: id,
      name: inquiry.name,
      email: inquiry.email,
      phone: inquiry.phone,
      message: [context, inquiry.message].filter(Boolean).join('\n') || undefined,
      timestamp: inquiry.submittedAt,
    })
  } catch {
    // Unexpected delivery failures are treated as pending.
  }
  const recorded = await store.finish(id, leaseId, delivered)
  // Never write contact details or provider response bodies to runtime logs.
  console.info('[contact]', id, recorded && delivered ? 'delivered' : 'pending')
  return recorded && delivered ? 'delivered' : 'pending'
}
