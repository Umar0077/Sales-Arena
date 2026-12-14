import { describe, it, expect, beforeAll } from "vitest";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runMigrations, migrationStatus, defaultMigrationsDir, MIGRATIONS } from "@/database/migrate-core.mjs";
import { pool, resetDatabase } from "./helpers";

const EXPECTED_TABLES = [
  "admin_users", "admin_sessions", "admin_login_attempts", "agents", "teams", "campaigns", "validated_sales", "sale_status_history",
  "sales_events_inbox", "sync_checkpoints", "reward_programs", "bonus_awards", "target_rules", "spin_credits",
  "spin_credit_transactions", "manual_spin_allocations", "automatic_spin_awards", "spin_results", "rewards_catalog",
  "admin_settings", "audit_logs", "arena_devices", "schema_migrations",
];

describe("migrations", () => {
  beforeAll(async () => {
    const p = pool();
    await p.query("DROP SCHEMA public CASCADE");
    await p.query("CREATE SCHEMA public");
  });

  it("applies every version in order on an empty database, exactly once", async () => {
    const first = await runMigrations(pool());
    expect(first.applied).toEqual(MIGRATIONS.map((m) => m.version));
    const second = await runMigrations(pool());
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(MIGRATIONS.map((m) => m.version));
    const { rows } = await pool().query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
    const tables = rows.map((r) => r.table_name);
    for (const t of EXPECTED_TABLES) expect(tables).toContain(t);
    const status = await migrationStatus(pool());
    expect(status.every((s) => s.applied && s.checksumMatches)).toBe(true);
  });

  it("concurrent runners do not apply anything twice (advisory lock)", async () => {
    await resetDatabase();
    const p = pool();
    await p.query("DROP SCHEMA public CASCADE");
    await p.query("CREATE SCHEMA public");
    const results = await Promise.all([runMigrations(p), runMigrations(p), runMigrations(p)]);
    const appliedTotal = results.flatMap((r) => r.applied);
    expect(appliedTotal.sort()).toEqual(MIGRATIONS.map((m) => m.version).sort());
    const { rows } = await p.query(`SELECT COUNT(*)::int AS n FROM schema_migrations`);
    expect(rows[0].n).toBe(MIGRATIONS.length);
  });

  it("upgrades a database where the old runner applied 001 (no checksum recorded)", async () => {
    const p = pool();
    await p.query("DROP SCHEMA public CASCADE");
    await p.query("CREATE SCHEMA public");
    // Reproduce the old runner exactly: tracking table without checksum + 001 SQL.
    await p.query(`CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await p.query(readFileSync(path.join(defaultMigrationsDir(), "001_initial_schema.sql"), "utf8"));
    await p.query(`INSERT INTO schema_migrations (version) VALUES ('001_initial_schema')`);
    // An existing sale from before the upgrade must survive and stay non-eligible.
    await p.query(`INSERT INTO agents (id, user_code, name, initials) VALUES ('agt_old', 'OLD1', 'Old Agent', 'OA')`);
    await p.query(`INSERT INTO validated_sales (id, case_id, user_code, agent_id, premium, validated_at) VALUES ('sale_c1', 'C1', 'OLD1', 'agt_old', 10, NOW())`);

    const res = await runMigrations(p);
    expect(res.applied).toEqual(MIGRATIONS.slice(1).map((m) => m.version));
    const sale = await p.query(`SELECT source, reward_eligible, status FROM validated_sales WHERE case_id = 'C1'`);
    expect(sale.rows[0]).toEqual({ source: "backfill", reward_eligible: false, status: "validated" });
    const cs = await p.query(`SELECT checksum FROM schema_migrations WHERE version = '001_initial_schema'`);
    expect(cs.rows[0].checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses to continue when an applied migration file was edited", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "sa-mig-"));
    cpSync(defaultMigrationsDir(), dir, { recursive: true });
    const f = path.join(dir, "002_admin_auth.sql");
    writeFileSync(f, readFileSync(f, "utf8") + "\n-- edited after apply\n");
    await expect(runMigrations(pool(), { dir })).rejects.toThrow(/checksum mismatch/);
  });

  it("foreign keys and checks reject invalid data", async () => {
    await resetDatabase();
    const p = pool();
    await expect(
      p.query(`INSERT INTO validated_sales (id, case_id, user_code, premium, validated_at) VALUES ('s', 'X', 'NOBODY', 1, NOW())`),
    ).rejects.toThrow(/foreign key/);
    await p.query(`INSERT INTO agents (id, user_code, name, initials) VALUES ('agt_a', 'A1', 'A', 'A')`);
    await p.query(`INSERT INTO spin_credits (id, user_code, agent_id) VALUES ('credit_A1', 'A1', 'agt_a')`);
    await expect(p.query(`UPDATE spin_credits SET available = -1 WHERE user_code = 'A1'`)).rejects.toThrow(/check constraint/);
    await expect(
      p.query(
        `INSERT INTO spin_credit_transactions (user_code, kind, quantity, balance_before, balance_after, idempotency_key) VALUES ('A1', 'consume', -1, 0, -1, 'k1')`,
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      p.query(`INSERT INTO admin_users (email, password_hash) VALUES ('x@y.z', 'plaintext')`),
    ).rejects.toThrow(/check constraint/);
    const fk = await p.query(`SELECT COUNT(*)::int AS n FROM pg_constraint WHERE contype = 'f'`);
    expect(fk.rows[0].n).toBeGreaterThanOrEqual(25);
    // Every foreign key is validated.
    const notValid = await p.query(`SELECT COUNT(*)::int AS n FROM pg_constraint WHERE contype = 'f' AND NOT convalidated`);
    expect(notValid.rows[0].n).toBe(0);
  });

  it("migration 012 upgrades a representative 001..011 database without deleting or resetting any existing data", async () => {
    const p = pool();
    await p.query("DROP SCHEMA public CASCADE");
    await p.query("CREATE SCHEMA public");
    await p.query(`CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY, checksum VARCHAR(64), applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    for (const m of MIGRATIONS.slice(0, 11)) {
      const sql = readFileSync(path.join(defaultMigrationsDir(), m.file), "utf8");
      await p.query(sql);
      const { createHash } = await import("node:crypto");
      await p.query(`INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)`, [m.version, createHash("sha256").update(sql).digest("hex")]);
    }
    // Seed representative existing records before 012 runs.
    await p.query(`INSERT INTO agents (id, user_code, name, initials) VALUES ('agt_rep', 'REP1', 'Rep Agent', 'RA')`);
    await p.query(`INSERT INTO validated_sales (id, case_id, user_code, agent_id, premium, validated_at, status) VALUES ('s_rep', 'C_REP', 'REP1', 'agt_rep', 99, NOW(), 'validated')`);
    await p.query(`INSERT INTO spin_credits (id, user_code, agent_id, available, manual_earned) VALUES ('credit_REP1', 'REP1', 'agt_rep', 5, 5)`);
    await p.query(`INSERT INTO spin_results (id, user_code, agent_id, reward_title, reward_color, reward_icon, status, mode) VALUES ('sr_rep', 'REP1', 'agt_rep', 'Gift Card', '#FFC857', 'gift', 'completed', 'server')`);

    const res = await runMigrations(p);
    expect(res.applied).toEqual(MIGRATIONS.slice(11).map(m => m.version));
    expect((await p.query(`SELECT available, manual_earned, expired, claimed_by, claimed_at FROM spin_credits WHERE user_code = 'REP1'`)).rows[0]).toEqual({
      available: 5,
      manual_earned: 5,
      expired: 0,
      claimed_by: null,
      claimed_at: null,
    });
    expect((await p.query(`SELECT COUNT(*)::int AS n FROM validated_sales WHERE case_id = 'C_REP'`)).rows[0].n).toBe(1);
    expect((await p.query(`SELECT COUNT(*)::int AS n FROM spin_results WHERE id = 'sr_rep'`)).rows[0].n).toBe(1);
  });
  it("migration 016 (authorized spin devices) upgrades a 001..015 database additively: existing displays become view-only, nothing is lost, a single controller is enforced", async () => {
    const p = pool();
    await p.query("DROP SCHEMA public CASCADE");
    await p.query("CREATE SCHEMA public");
    await p.query(`CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY, checksum VARCHAR(64), applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const { createHash } = await import("node:crypto");
    for (const m of MIGRATIONS.slice(0, 15)) {
      const sql = readFileSync(path.join(defaultMigrationsDir(), m.file), "utf8");
      await p.query(sql);
      await p.query(`INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)`, [m.version, createHash("sha256").update(sql).digest("hex")]);
    }
    await p.query(`INSERT INTO agents (id, user_code, name, initials) VALUES ('agt_m', 'MIG1', 'Mig Agent', 'MA')`);
    await p.query(`INSERT INTO spin_credits (id, user_code, agent_id, available, manual_earned) VALUES ('credit_MIG1', 'MIG1', 'agt_m', 4, 4)`);
    await p.query(`INSERT INTO arena_devices (label, token_hash, paired_at) VALUES ('Old paired TV', 'abc123', NOW())`);

    const res = await runMigrations(p);
    expect(res.applied).toEqual(["016_spin_device_authorization"]);
    // existing display: still paired, still valid credential, but NOT authorized to spin until an admin says so
    expect((await p.query(`SELECT label, token_hash, kind, spin_authorized, revoked_at FROM arena_devices`)).rows).toEqual([
      { label: "Old paired TV", token_hash: "abc123", kind: "paired", spin_authorized: false, revoked_at: null },
    ]);
    expect((await p.query(`SELECT available, manual_earned FROM spin_credits WHERE user_code = 'MIG1'`)).rows[0]).toEqual({ available: 4, manual_earned: 4 });
    // the database itself allows at most one active controller
    await p.query(`INSERT INTO arena_devices (label, token_hash, spin_authorized) VALUES ('A', 'h1', TRUE)`);
    await expect(p.query(`INSERT INTO arena_devices (label, token_hash, spin_authorized) VALUES ('B', 'h2', TRUE)`)).rejects.toThrow(/uq_arena_devices_single_spin_controller/);
    await p.query(`INSERT INTO arena_devices (label, token_hash, spin_authorized, revoked_at) VALUES ('C', 'h3', TRUE, NOW())`); // revoked rows do not count
    // idempotent
    expect((await runMigrations(p)).applied).toEqual([]);
  });
});
