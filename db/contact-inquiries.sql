-- Run once on the selected private PostgreSQL database before enabling the route.
CREATE TABLE IF NOT EXISTS contact_inquiries (
  id uuid PRIMARY KEY,
  payload jsonb NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  delivery_status text NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'delivered')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_id uuid,
  lease_until timestamptz,
  delivered_at timestamptz
);
CREATE INDEX IF NOT EXISTS contact_inquiries_submitted_at_idx
  ON contact_inquiries (submitted_at DESC);
