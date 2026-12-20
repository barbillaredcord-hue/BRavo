-- Phase 02: additive, pilot-only. No automatic publication.
CREATE TABLE IF NOT EXISTS bravo_pilot_profiles (
 partner_id uuid PRIMARY KEY REFERENCES bravo_partners(id) ON DELETE RESTRICT,
 slug text NOT NULL UNIQUE CHECK (slug IN ('aluxor','bosquereal')),
 published_at timestamptz,
 quotes_enabled boolean NOT NULL DEFAULT false,
 CHECK (NOT quotes_enabled OR published_at IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS bravo_requests (
 id text PRIMARY KEY,created_at timestamptz NOT NULL DEFAULT now(),business text NOT NULL,category text NOT NULL,
 need text NOT NULL,goal text NOT NULL,details text NOT NULL DEFAULT '',contact text NOT NULL,
 status text NOT NULL DEFAULT 'Nueva' CHECK(status IN ('Nueva','En proceso','Cerrada'))
);
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES bravo_partners(id) ON DELETE RESTRICT;
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS service_id uuid REFERENCES bravo_partner_services(id) ON DELETE RESTRICT;
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS client_request_id uuid;
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS consent_version text;
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS consented_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS bravo_requests_client_request_idx ON bravo_requests(client_request_id);
CREATE INDEX IF NOT EXISTS bravo_requests_partner_created_idx ON bravo_requests(partner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS bravo_quote_limits (
 scope_key text NOT NULL,
 bucket_start timestamptz NOT NULL,
 used integer NOT NULL DEFAULT 1 CHECK (used>0),
 PRIMARY KEY(scope_key,bucket_start)
);
CREATE TABLE IF NOT EXISTS bravo_quote_config (
 id smallint PRIMARY KEY CHECK(id=1),
 rate_key text NOT NULL
);
INSERT INTO bravo_quote_config(id,rate_key) VALUES(1,gen_random_uuid()::text||gen_random_uuid()::text) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS bravo_pilot_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner_id uuid NOT NULL REFERENCES bravo_partners(id) ON DELETE RESTRICT,
 event text NOT NULL CHECK(event IN ('published','suspended')),
 actor text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO bravo_partners(id,legal_name,display_name,description,status) VALUES
 ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','ALUXOR','ALUXOR','Taller de aluminio y vidrio. Soluciones a medida para espacios residenciales y comerciales.','draft'),
 ('4d5f8b63-d49f-4a41-9e10-5a66ba211002','BosqueReal','BosqueReal','Taller de carpintería y mobiliario a medida. Proyectos en melamina para hogar y negocio.','draft')
 ON CONFLICT(id) DO NOTHING;
INSERT INTO bravo_pilot_profiles(partner_id,slug)
 SELECT id, CASE id WHEN '4d5f8b63-d49f-4a41-9e10-5a66ba211001'::uuid THEN 'aluxor' ELSE 'bosquereal' END
 FROM bravo_partners WHERE (id='4d5f8b63-d49f-4a41-9e10-5a66ba211001' AND display_name='ALUXOR') OR (id='4d5f8b63-d49f-4a41-9e10-5a66ba211002' AND display_name='BosqueReal')
 ON CONFLICT DO NOTHING;
INSERT INTO bravo_partner_services(id,partner_id,title,description,category,active)
 SELECT v.id::uuid,v.partner_id::uuid,v.title,v.description,'Construcción',false FROM (VALUES
 ('a11c0001-2c77-4d3c-8c10-000000000001','4d5f8b63-d49f-4a41-9e10-5a66ba211001','Canceles de baño','Diseño y fabricación de canceles de aluminio y vidrio según medidas del proyecto'),
 ('a11c0001-2c77-4d3c-8c10-000000000002','4d5f8b63-d49f-4a41-9e10-5a66ba211001','Ventanas y puertas de aluminio','Soluciones de aluminio y vidrio a medida para hogar y negocio'),
 ('a11c0001-2c77-4d3c-8c10-000000000003','4d5f8b63-d49f-4a41-9e10-5a66ba211001','Vidrio y espejos a medida','Proyectos de vidrio y espejos según las especificaciones del cliente'),
 ('b05c0001-2c77-4d3c-8c10-000000000001','4d5f8b63-d49f-4a41-9e10-5a66ba211002','Closets y cocinas','Fabricación de closets y cocinas de carpintería en melamina a medida'),
 ('b05c0001-2c77-4d3c-8c10-000000000002','4d5f8b63-d49f-4a41-9e10-5a66ba211002','Muebles y escritorios','Mobiliario de carpintería, escritorios y repisas personalizados'),
 ('b05c0001-2c77-4d3c-8c10-000000000003','4d5f8b63-d49f-4a41-9e10-5a66ba211002','Proyectos de melamina','Diseños de carpintería y fabricación según espacio y necesidad')
 ) AS v(id,partner_id,title,description)
 JOIN bravo_pilot_profiles pilot ON pilot.partner_id=v.partner_id::uuid
 ON CONFLICT(id) DO NOTHING;
