-- Phase 03. Additive, no invitations, identities or sessions seeded.
CREATE TABLE IF NOT EXISTS bravo_business_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner_id uuid NOT NULL REFERENCES bravo_pilot_profiles(partner_id) ON DELETE RESTRICT,
 label text NOT NULL CHECK (length(label) BETWEEN 2 AND 80),
 token_hash text NOT NULL UNIQUE,
 created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS bravo_business_members (
 id uuid PRIMARY KEY REFERENCES bravo_business_invites(id) ON DELETE RESTRICT,
 partner_id uuid NOT NULL REFERENCES bravo_pilot_profiles(partner_id) ON DELETE RESTRICT,
 label text NOT NULL,
 credential_id text NOT NULL UNIQUE,
 public_key bytea NOT NULL,
 counter bigint NOT NULL DEFAULT 0 CHECK(counter>=0),
 transports jsonb NOT NULL DEFAULT '[]'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz,
 revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS bravo_business_challenges (
 challenge_hash text PRIMARY KEY,
 purpose text NOT NULL CHECK(purpose IN ('register','authenticate')),
 invite_id uuid REFERENCES bravo_business_invites(id) ON DELETE RESTRICT,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 CHECK ((purpose='register')=(invite_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS bravo_business_sessions (
 token_hash text PRIMARY KEY,
 member_id uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS bravo_business_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner_id uuid NOT NULL REFERENCES bravo_pilot_profiles(partner_id) ON DELETE RESTRICT,
 member_id uuid REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 event text NOT NULL CHECK(event IN ('invite_created','invite_revoked','enrolled','member_revoked','lead_status','profile_edit','service_edit','service_create')),
 actor text NOT NULL,
 entity_id text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bravo_business_invites_partner_idx ON bravo_business_invites(partner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS bravo_business_members_partner_idx ON bravo_business_members(partner_id);
CREATE INDEX IF NOT EXISTS bravo_business_sessions_member_idx ON bravo_business_sessions(member_id);
CREATE INDEX IF NOT EXISTS bravo_business_challenges_expiry_idx ON bravo_business_challenges(expires_at);
CREATE INDEX IF NOT EXISTS bravo_business_audit_partner_idx ON bravo_business_audit(partner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS bravo_business_consent_idx ON bravo_requests(partner_id,consent_version,created_at DESC);
ALTER TABLE bravo_partner_services ADD COLUMN IF NOT EXISTS provider_enabled boolean NOT NULL DEFAULT true;
