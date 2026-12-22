-- Additive. Earlier requests/applications retain NULL phones and their original consent.
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS contact_phone text CHECK (contact_phone ~ '^[+][1-9][0-9]{7,14}$');
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS phone_consent_version text;
ALTER TABLE bravo_requests ADD COLUMN IF NOT EXISTS phone_consented_at timestamptz CHECK ((contact_phone IS NULL AND phone_consent_version IS NULL AND phone_consented_at IS NULL) OR (contact_phone IS NOT NULL AND phone_consent_version IS NOT NULL AND phone_consent_version='bravo-quote-phone-v1' AND phone_consented_at IS NOT NULL));
CREATE TABLE IF NOT EXISTS bravo_partner_applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_name text NOT NULL,contact_email text NOT NULL,service_description text NOT NULL,
 website_url text,status text NOT NULL DEFAULT 'pending_review'
 CHECK(status IN ('pending_review','approved','rejected')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE bravo_partner_applications ADD COLUMN IF NOT EXISTS contact_phone text CHECK (contact_phone ~ '^[+][1-9][0-9]{7,14}$');
ALTER TABLE bravo_partner_applications ADD COLUMN IF NOT EXISTS phone_consent_version text;
ALTER TABLE bravo_partner_applications ADD COLUMN IF NOT EXISTS phone_consented_at timestamptz CHECK ((contact_phone IS NULL AND phone_consent_version IS NULL AND phone_consented_at IS NULL) OR (contact_phone IS NOT NULL AND phone_consent_version IS NOT NULL AND phone_consent_version='bravo-partner-phone-v1' AND phone_consented_at IS NOT NULL));
