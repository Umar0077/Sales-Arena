-- 016_spin_device_authorization
-- Authorized Spin Devices: only an explicitly authorized Sales Arena screen may start, claim or
-- complete a spin. Additive and backward-compatible: no existing rows are changed except by the
-- column defaults (every existing display starts as VIEW ONLY until an admin authorizes it), and
-- no sales, spins, rewards, prizes or history are touched.

-- Every Arena browser gets a server-registered identity in arena_devices (kind = 'screen').
-- Displays paired the old way (/pair) keep kind = 'paired' and behave exactly as before.
ALTER TABLE arena_devices ADD COLUMN IF NOT EXISTS kind VARCHAR(16) NOT NULL DEFAULT 'paired';
ALTER TABLE arena_devices ADD COLUMN IF NOT EXISTS spin_authorized BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE arena_devices ADD COLUMN IF NOT EXISTS spin_authorized_at TIMESTAMPTZ;
ALTER TABLE arena_devices ADD COLUMN IF NOT EXISTS spin_authorized_by UUID REFERENCES admin_users(id) ON DELETE SET NULL;
ALTER TABLE arena_devices ADD COLUMN IF NOT EXISTS first_seen_ip VARCHAR(64);
ALTER TABLE arena_devices ADD COLUMN IF NOT EXISTS user_agent VARCHAR(256);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_arena_devices_kind') THEN
        ALTER TABLE arena_devices ADD CONSTRAINT chk_arena_devices_kind CHECK (kind IN ('paired', 'screen'));
    END IF;
END $$;

-- At most ONE primary Spin Controller at any time, enforced by the database itself
-- (two concurrent authorizations cannot both succeed).
CREATE UNIQUE INDEX IF NOT EXISTS uq_arena_devices_single_spin_controller
    ON arena_devices ((TRUE)) WHERE spin_authorized AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_arena_devices_last_seen ON arena_devices(last_seen_at) WHERE revoked_at IS NULL;

-- Short-lived, one-time pairing codes. Only a hash of each code is stored.
CREATE TABLE IF NOT EXISTS arena_spin_pairing_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL,
    device_id UUID NOT NULL REFERENCES arena_devices(id) ON DELETE CASCADE,
    code_hash VARCHAR(64) NOT NULL,
    requested_by UUID REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    consumed_by UUID REFERENCES admin_users(id) ON DELETE SET NULL,
    superseded_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_spin_pairing_open ON arena_spin_pairing_codes(code_hash) WHERE consumed_at IS NULL AND superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_spin_pairing_device ON arena_spin_pairing_codes(device_id, created_at DESC);
