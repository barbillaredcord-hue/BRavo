-- Phase 05. Additive only. No offers, projects or events are seeded.
CREATE TABLE IF NOT EXISTS bravo_commercial_quotes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id text NOT NULL REFERENCES bravo_requests(id) ON DELETE RESTRICT,
 version integer NOT NULL CHECK(version>0),
 created_by uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 client_operation_id uuid NOT NULL,
 currency text NOT NULL DEFAULT 'MXN' CHECK(currency='MXN'),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 30),
 total_cents bigint NOT NULL CHECK(total_cents BETWEEN 1 AND 1000000000),
 terms text NOT NULL DEFAULT '' CHECK(length(terms)<=1000),
 validity_days integer NOT NULL CHECK(validity_days BETWEEN 1 AND 30),
 status text NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','accepted','rejected','withdrawn')),
 created_at timestamptz NOT NULL DEFAULT now(),
 valid_until timestamptz NOT NULL,
 decided_at timestamptz,
 UNIQUE(request_id,version),
 UNIQUE(request_id,client_operation_id),
 CHECK(valid_until>created_at),
 CHECK((status='sent')=(decided_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bravo_commercial_one_offer_idx ON bravo_commercial_quotes(request_id) WHERE status IN ('sent','accepted');
CREATE TABLE IF NOT EXISTS bravo_commercial_projects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id text NOT NULL UNIQUE REFERENCES bravo_requests(id) ON DELETE RESTRICT,
 quote_id uuid NOT NULL UNIQUE REFERENCES bravo_commercial_quotes(id) ON DELETE RESTRICT,
 stage text NOT NULL DEFAULT 'accepted' CHECK(stage IN ('accepted','planning','in_progress','ready','completed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bravo_commercial_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 quote_id uuid NOT NULL REFERENCES bravo_commercial_quotes(id) ON DELETE RESTRICT,
 event text NOT NULL CHECK(event IN ('quote_sent','quote_accepted','quote_rejected','quote_withdrawn','project_stage')),
 actor_type text NOT NULL CHECK(actor_type IN ('customer','provider')),
 actor_id uuid NOT NULL,
 stage text CHECK(stage IS NULL OR stage IN ('planning','in_progress','ready','completed')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((event='project_stage')=(stage IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS bravo_commercial_events_quote_idx ON bravo_commercial_events(quote_id,created_at,id);
