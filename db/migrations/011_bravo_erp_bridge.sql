-- Phase 08. Explicit provider/workspace pairing and project sharing. No credentials or links seeded.
CREATE TABLE IF NOT EXISTS bravo_erp_connections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner_id uuid NOT NULL UNIQUE REFERENCES bravo_pilot_profiles(partner_id) ON DELETE RESTRICT,
 workspace_id uuid NOT NULL,
 issued_by uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 token_hash text UNIQUE CHECK(token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,workspace_id),
 CHECK((token_hash IS NULL)=(expires_at IS NULL))
);
CREATE TABLE IF NOT EXISTS bravo_erp_project_links (
 project_id uuid PRIMARY KEY REFERENCES bravo_commercial_projects(id) ON DELETE RESTRICT,
 connection_id uuid NOT NULL,
 workspace_id uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 linked_by uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 external_quote_id uuid,
 erp_status text CHECK(erp_status IN ('pending','cutting','fabricating','assembly','ready','installing','delivered','rejected')),
 source_order_id uuid,
 source_updated_at timestamptz,
 synced_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(connection_id,workspace_id) REFERENCES bravo_erp_connections(id,workspace_id) ON DELETE RESTRICT,
 UNIQUE(workspace_id,external_quote_id),
 CHECK((erp_status IS NULL)=(source_order_id IS NULL) AND (erp_status IS NULL)=(source_updated_at IS NULL) AND (erp_status IS NULL)=(synced_at IS NULL)),
 CHECK(erp_status IS NULL OR external_quote_id IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS bravo_erp_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid NOT NULL REFERENCES bravo_erp_connections(id) ON DELETE RESTRICT,
 project_id uuid REFERENCES bravo_commercial_projects(id) ON DELETE RESTRICT,
 member_id uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 event text NOT NULL CHECK(event IN ('token_issued','token_revoked','project_shared','project_unshared','quote_linked','progress_synced')),
 erp_status text CHECK(erp_status IN ('pending','cutting','fabricating','assembly','ready','installing','delivered','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((event='progress_synced')=(erp_status IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS bravo_erp_events_connection_idx ON bravo_erp_events(connection_id,created_at DESC);
CREATE INDEX IF NOT EXISTS bravo_erp_links_connection_idx ON bravo_erp_project_links(connection_id,project_id) WHERE enabled;
