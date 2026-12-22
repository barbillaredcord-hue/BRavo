-- Explicit request sharing and private imported quote drafts. Existing offers are unchanged.
CREATE TABLE IF NOT EXISTS bravo_erp_quote_drafts (
 request_id text PRIMARY KEY REFERENCES bravo_requests(id) ON DELETE RESTRICT,
 connection_id uuid NOT NULL,
 workspace_id uuid NOT NULL,
 shared boolean NOT NULL DEFAULT true,
 shared_by uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 external_quote_id uuid,
 source_version integer CHECK(source_version>0),
 source_folio text CHECK(length(source_folio)<=100),
 items jsonb CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 30),
 total_cents bigint CHECK(total_cents BETWEEN 1 AND 1000000000),
 terms text CHECK(length(terms)<=1000),
 validity_days integer CHECK(validity_days BETWEEN 1 AND 30),
 imported_at timestamptz,
 sent_quote_id uuid UNIQUE REFERENCES bravo_commercial_quotes(id) ON DELETE RESTRICT,
 sent_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(connection_id,workspace_id) REFERENCES bravo_erp_connections(id,workspace_id) ON DELETE RESTRICT,
 UNIQUE(workspace_id,external_quote_id),
 CHECK((external_quote_id IS NULL AND source_version IS NULL AND source_folio IS NULL AND items IS NULL AND total_cents IS NULL AND terms IS NULL AND validity_days IS NULL AND imported_at IS NULL) OR
 (external_quote_id IS NOT NULL AND source_version IS NOT NULL AND source_folio IS NOT NULL AND items IS NOT NULL AND total_cents IS NOT NULL AND terms IS NOT NULL AND validity_days IS NOT NULL AND imported_at IS NOT NULL)),
 CHECK((sent_quote_id IS NULL)=(sent_at IS NULL)),
 CHECK(sent_quote_id IS NULL OR external_quote_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS bravo_erp_quote_drafts_connection_idx ON bravo_erp_quote_drafts(connection_id,request_id) WHERE shared;
