-- Additive recognition only. No sales, membership, reward or payout changes.
CREATE TABLE daily_hero_runs (
 id TEXT PRIMARY KEY,
 scheduled_at TIMESTAMPTZ NOT NULL UNIQUE,
 schedule_timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
 status TEXT NOT NULL CHECK (status IN ('pending','published','skipped','failed')),
 snapshot JSONB,
 config JSONB NOT NULL,
 attempted_at TIMESTAMPTZ NOT NULL,
 generated_at TIMESTAMPTZ,
 published_at TIMESTAMPTZ,
 expires_at TIMESTAMPTZ NOT NULL,
 attempts INT NOT NULL DEFAULT 1,
 error TEXT,
 reason TEXT
);
CREATE TABLE daily_hero_health (
 id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
 heartbeat_at TIMESTAMPTZ NOT NULL,
 error TEXT
);
CREATE TABLE daily_hero_acks (
 ceremony_id TEXT NOT NULL REFERENCES daily_hero_runs(id),
 display_id TEXT NOT NULL,
 phase TEXT NOT NULL CHECK (phase IN ('started','completed','interrupted')),
 received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY (ceremony_id, display_id, phase)
);
