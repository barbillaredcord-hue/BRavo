-- Durable links are explicitly redeemed by an authenticated ERP administrator.
-- Historic connections remain pending, never automatically elevated.
ALTER TABLE bravo_erp_connections ADD COLUMN IF NOT EXISTS paired_at timestamptz;
ALTER TABLE bravo_erp_connections ADD COLUMN IF NOT EXISTS paired_by_erp_user uuid;
CREATE UNIQUE INDEX IF NOT EXISTS bravo_erp_external_workspace_unique ON bravo_erp_connections(workspace_id) WHERE partner_id NOT IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001'::uuid,'4d5f8b63-d49f-4a41-9e10-5a66ba211002'::uuid);
CREATE TABLE IF NOT EXISTS bravo_erp_pair_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid NOT NULL REFERENCES bravo_erp_connections(id) ON DELETE RESTRICT,
 event text NOT NULL CHECK(event IN ('paired','erp_disconnected','provider_disconnected')),
 erp_user_id uuid,
 provider_member_id uuid REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((erp_user_id IS NULL)<>(provider_member_id IS NULL))
);
CREATE INDEX IF NOT EXISTS bravo_erp_pair_events_connection_idx ON bravo_erp_pair_events(connection_id,created_at DESC);
ALTER TABLE bravo_erp_connections ADD CONSTRAINT bravo_erp_pair_fields_consistent CHECK ((paired_at IS NULL)=(paired_by_erp_user IS NULL) AND (paired_at IS NULL OR (token_hash IS NULL AND expires_at IS NULL)));
CREATE TABLE IF NOT EXISTS bravo_erp_signed_mutations (
 nonce uuid PRIMARY KEY,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Permit explicit admin enrollment of future companies without publishing any business.
ALTER TABLE bravo_pilot_profiles DROP CONSTRAINT IF EXISTS bravo_pilot_profiles_slug_check;
ALTER TABLE bravo_pilot_profiles ADD CONSTRAINT bravo_pilot_profiles_slug_check CHECK (slug IN ('aluxor','bosquereal') OR slug ~ '^empresa-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
