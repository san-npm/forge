/**
 * Lead notification dispatcher.
 *
 * Contact delivery uses the durable inbox. The legacy newsletter dispatcher
 * fans out to the existing sinks:
 *
 *   1. console.log (always)        — legacy runtime logs (retention is limited).
 *   2. NOTIFICATION_WEBHOOK_URL    — generic JSON POST (Slack, Discord, Make, Zapier, …).
 *   3. Telegram (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) — instant ping to Clément.
 *
 * The contact route stores each enquiry independently before dispatching.
 * Runtime logs and notifications alone are not durable storage.
 */

const WEBHOOK_URL = process.env.NOTIFICATION_WEBHOOK_URL
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID

interface NotificationPayload {
  type: 'new_contact' | 'new_subscriber'
  email: string
  name?: string
  phone?: string
  message?: string
  timestamp: string
  inquiryId?: string
}

const FETCH_TIMEOUT_MS = 4000

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  return await fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
}

export async function sendNotification(payload: NotificationPayload): Promise<void> {
  // Legacy newsletter logging. Not a durable inbox; contact delivery does not use this function.
  // Use a stable, greppable prefix so logs can be queried.
  console.log(
    `[lead] ${payload.type} ${JSON.stringify({
      email: payload.email,
      name: payload.name,
      phone: payload.phone,
      message: payload.message?.slice(0, 500),
      timestamp: payload.timestamp,
    })}`,
  )

  // 2 + 3. Fan-out delivery — any failures are swallowed so the API stays 200.
  await Promise.allSettled([sendToWebhook(payload), sendToTelegram(payload)])
}

/** Contact delivery succeeds when at least one configured sink confirms it. */
export async function deliverContactNotification(payload: NotificationPayload): Promise<boolean> {
  const results = await Promise.all([sendToWebhook(payload), sendToTelegram(payload)])
  return results.some(Boolean)
}

async function sendToWebhook(payload: NotificationPayload): Promise<boolean> {
  if (!WEBHOOK_URL) return false
  try {
    const response = await fetchWithTimeout(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: formatMessage(payload),
        ...payload,
      }),
    })
    return response.ok
  } catch {
    console.error('[lead] webhook delivery failed')
    return false
  }
}

async function sendToTelegram(payload: NotificationPayload): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return false
  try {
    const response = await fetchWithTimeout(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: formatTelegram(payload),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    })
    if (!response.ok) return false
    const result = await response.json() as { ok?: boolean }
    return result.ok === true
  } catch {
    console.error('[lead] telegram delivery failed')
    return false
  }
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function formatMessage(payload: NotificationPayload): string {
  if (payload.type === 'new_contact') {
    return `New contact from ${payload.name} (${payload.email})${payload.inquiryId ? ` [${payload.inquiryId}]` : ''}${payload.message ? `: ${payload.message}` : ''}`
  }
  return `New newsletter subscriber: ${payload.email}`
}

function formatTelegram(payload: NotificationPayload): string {
  if (payload.type === 'new_contact') {
    const name = escapeHtml(payload.name || 'Unknown')
    const email = escapeHtml(payload.email)
    const phone = payload.phone ? `\n📞 ${escapeHtml(payload.phone)}` : ''
    const message = payload.message ? `\n💬 ${escapeHtml(payload.message.slice(0, 2000))}` : ''
    return `<b>🔥 OpenLetz — New contact</b>\n👤 ${name}\n✉️ ${email}${phone}${message}${payload.inquiryId ? `\nID: ${payload.inquiryId} (full inquiry in admin inbox)` : ''}`
  }
  return `<b>📬 OpenLetz — New newsletter subscriber</b>\n✉️ ${escapeHtml(payload.email)}`
}
