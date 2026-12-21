-- Phase 06. Additive private project records, no seed data.
ALTER TABLE bravo_commercial_projects ADD COLUMN IF NOT EXISTS project_revision bigint NOT NULL DEFAULT 0 CHECK(project_revision>=0);
ALTER TABLE bravo_commercial_projects ADD COLUMN IF NOT EXISTS delivery_confirmed_at timestamptz;
CREATE TABLE IF NOT EXISTS bravo_project_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES bravo_commercial_projects(id) ON DELETE RESTRICT,
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 8),
 created_by uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 filename text NOT NULL CHECK(length(filename) BETWEEN 1 AND 120),
 mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','application/pdf')),
 category text NOT NULL CHECK(category IN ('progress','document','plan','delivery')),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=500),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 524288),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 content bytea NOT NULL CHECK(octet_length(content)=byte_size),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,slot)
);
CREATE TABLE IF NOT EXISTS bravo_project_installations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES bravo_commercial_projects(id) ON DELETE RESTRICT,
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 30),
 created_by uuid NOT NULL REFERENCES bravo_business_members(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('work','installation')),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 scheduled_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_progress','completed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,slot)
);
CREATE TABLE IF NOT EXISTS bravo_project_delivery_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES bravo_commercial_projects(id) ON DELETE RESTRICT,
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 11),
 customer_id uuid NOT NULL REFERENCES bravo_customers(id) ON DELETE RESTRICT,
 decision text NOT NULL CHECK(decision IN ('observed','accepted')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500 AND (decision<>'observed' OR length(trim(note))>0)),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,slot),
 CHECK(decision='accepted' OR slot<=10)
);
CREATE UNIQUE INDEX IF NOT EXISTS bravo_project_delivery_once_idx ON bravo_project_delivery_reviews(project_id) WHERE decision='accepted';
CREATE TABLE IF NOT EXISTS bravo_project_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES bravo_commercial_projects(id) ON DELETE RESTRICT,
 actor_type text NOT NULL CHECK(actor_type IN ('provider','customer')),
 actor_id uuid NOT NULL,
 client_operation_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 event text NOT NULL CHECK(event IN ('evidence_added','installation_scheduled','installation_started','installation_completed','installation_cancelled','delivery_observed','delivery_accepted')),
 entity_id uuid NOT NULL,
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,client_operation_id)
);
CREATE INDEX IF NOT EXISTS bravo_project_events_project_idx ON bravo_project_events(project_id,created_at,id);
