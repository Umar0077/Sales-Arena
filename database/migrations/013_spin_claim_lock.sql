-- 013_spin_claim_lock
-- Lightweight atomic claim lock on spin_credits so only one open Sales Arena screen can start a spin at once.
ALTER TABLE spin_credits ADD COLUMN IF NOT EXISTS claimed_by VARCHAR(128);
ALTER TABLE spin_credits ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;
