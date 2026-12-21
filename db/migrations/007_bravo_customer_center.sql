-- Phase 04. Additive. Existing requests remain unlinked and consent is unchanged.
CREATE TABLE IF NOT EXISTS bravo_customers (
 id uuid PRIMARY KEY,
 credential_id text NOT NULL UNIQUE,
 public_key bytea NOT NULL,
 counter bigint NOT NULL DEFAULT 0 CHECK(counter>=0),
 transports jsonb NOT NULL DEFAULT '[]'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz,
 revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS bravo_customer_challenges (
 challenge_hash text PRIMARY KEY,
 purpose text NOT NULL CHECK(purpose IN ('register','authenticate')),
 customer_id uuid,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 CHECK ((purpose='register')=(customer_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS bravo_customer_sessions (
 token_hash text PRIMARY KEY,
 customer_id uuid NOT NULL REFERENCES bravo_customers(id) ON DELETE RESTRICT,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz
);
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES bravo_customers(id) ON DELETE RESTRICT;
CREATE TABLE IF NOT EXISTS bravo_request_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id text NOT NULL REFERENCES bravo_requests(id) ON DELETE RESTRICT,
 sender_type text NOT NULL CHECK(sender_type IN ('customer','provider')),
 sender_id uuid NOT NULL,
 client_message_id uuid NOT NULL,
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(request_id,sender_type,sender_id,client_message_id)
);
CREATE INDEX IF NOT EXISTS bravo_customer_sessions_owner_idx ON bravo_customer_sessions(customer_id);
CREATE INDEX IF NOT EXISTS bravo_customer_challenges_expiry_idx ON bravo_customer_challenges(expires_at);
CREATE INDEX IF NOT EXISTS bravo_requests_customer_idx ON bravo_requests(customer_id,created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bravo_request_messages_thread_idx ON bravo_request_messages(request_id,created_at DESC,id);
