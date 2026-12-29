# Durable contact inbox
Scope: project enquiries only. No change to public form fields, Calendly, or
newsletter subscription/consent. No service is provisioned by this change.

## Setup before merging or deploying

1. Confirm the Openletz production Vercel project/domain and its existing
   storage/notification configuration. Check aggregate `/api/contact` errors
   without reading customer content. Choose an existing suitable private
   PostgreSQL database (dedicated Openletz schema/database and restricted role),
   or obtain approval for a new service. Confirm processing region, access,
   retention, backup/recovery and cost before attaching it.
2. Run `db/contact-inquiries.sql` as the migration owner. Give the app only
   SELECT, INSERT and UPDATE on the contact table (no schema-definition or
   deletion privilege; retention is a separate operator duty). Use a pooled URL
   with verified TLS, configured server-side as `CONTACT_DATABASE_URL`.
   Never put a database URL in public/client environment variables or Git.
3. Preview first, with an isolated disposable database, a separate admin
   token and stub webhook/Telegram destinations. Existing production values
   must not be inherited into preview tests. Contact route returns 503 when
   storage is unavailable or unconfigured; do not promote without configuration.
4. Configure at least one approved notification destination using the existing
   variables `NOTIFICATION_WEBHOOK_URL` and/or
   `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`, and `ADMIN_TOKEN` for the
   existing private inbox. Verify actual recipients before sending customer
   data. The contact route requires a confirmed provider response before marking
   notification delivered. The generic webhook's documented HTTP 2xx is treated
   as acknowledgement, not proof a person read it. Telegram also requires ok:true.
5. Exercise the isolated preview: synthetic inquiry with each qualifier;
   storage unavailable gives 503, no notification; a provider rejection still
   saves the inquiry with pending status; reusing the same request key does not
   create a duplicate; authenticated retry marks delivered only on confirmation.
   Confirm unauthenticated inbox and retry are rejected, and logs contain only
   the inquiry ID and operational status. Never test using live customer data.
6. Review FR/EN/DE privacy text against actual storage and notification
   recipients, retention and regions before promotion. Old local contact JSON
   is read-only for legacy inbox visibility; evaluate historical exports only
   with authorization. No automatic import or deletion of historical data.

## Operation

- The public POST accepts an optional UUIDv4 `Idempotency-Key`. The form keeps
  one key while the submitted data remains identical in that page session. A
  replay with the same key and payload returns the same saved inquiry. A
  different payload with that key is rejected. External clients should retain
  their key across retries. Without a key, separate requests are separate
  inquiries.
- Success means a committed database record, not guaranteed notification.
  The server awaits a bounded attempt to notify both configured sinks; a
  confirmed success from either is sufficient. If both fail, the item remains
  pending in `/admin/notifications`. The complete message and all qualifiers
  stay in the database even if a notification is shortened. The admin has a
  **Retry notification** action (authenticated POST `/api/notifications`
  with `{"id":"<inquiry UUID>"}`). No job or cron is enabled automatically:
  check the pending inbox regularly until an approved scheduler is configured.
- Atomic leases prevent concurrent attempts on the same inquiry. A lease
  expires after 60 seconds so a crashed invocation can be retried. A provider
  may have accepted a notification despite a timeout or interrupted state
  update; retries are at-least-once, not exactly-once. Each contact notification
  includes the stable ID for deduplication. No notification is intentionally
  retried once marked delivered.
- This is not a CRM, bulk mailer or subscription system. The newsletter remains
  separate and its old local persistence needs its own review. The dashboard
  reads legacy subscriber data as before. No contacts are automatically
  subscribed. Define deletion/retention with the chosen data processor.
