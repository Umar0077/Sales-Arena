-- Append-only target versions. Existing sales, memberships, floor targets and rewards are untouched.
CREATE TABLE IF NOT EXISTS team_sales_targets (
  id BIGSERIAL PRIMARY KEY,
  team_id VARCHAR(64) NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  period_type VARCHAR(8) NOT NULL CHECK (period_type IN ('day','week','month')),
  target INT NOT NULL CHECK (target BETWEEN 1 AND 1000000),
  effective_from DATE NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  note VARCHAR(300),
  created_by UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_team_sales_targets_effective
  ON team_sales_targets(team_id, period_type, effective_from DESC, id DESC);
