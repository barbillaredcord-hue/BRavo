-- Phase 07. Durable personal notification receipts. No seeded notifications.
CREATE TABLE IF NOT EXISTS bravo_notification_receipts (
 actor_type text NOT NULL CHECK(actor_type IN ('provider','customer')),
 actor_id uuid NOT NULL,
 notification_key text NOT NULL CHECK(length(notification_key) BETWEEN 1 AND 180),
 read_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_type,actor_id,notification_key)
);
CREATE INDEX IF NOT EXISTS bravo_project_installations_open_idx ON bravo_project_installations(project_id,scheduled_at,id) WHERE status IN ('scheduled','in_progress');
