import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "../src/infrastructure/database/migrate";
import type { DB } from "../src/infrastructure/database/db";
import {
  announcementVisible,
  createBypassToken,
  environmentOverride,
  maintenanceDecision,
  maintenancePage,
  OPEN,
  verifyBypassToken,
} from "../src/infrastructure/maintenance/policy";
import { readMaintenance, writeMaintenance } from "../src/infrastructure/maintenance/state";

const SECRET = "x".repeat(40);

test("maintenance : ce qui passe, ce qui est refusé", () => {
  const d = maintenanceDecision;
  assert.equal(d("open", "POST", "/api/store/a/orders", false), "pass");

  // Lecture seule : on consulte, on n'écrit pas (formulaires, API, webhooks rejoués plus tard).
  assert.equal(d("read_only", "GET", "/r/chez-a", false), "pass");
  assert.equal(d("read_only", "GET", "/api/me", false), "pass");
  assert.equal(d("read_only", "POST", "/api/store/a/orders", false), "refuse");
  assert.equal(d("read_only", "POST", "/api/webhooks/billing", false), "refuse");
  assert.equal(d("read_only", "DELETE", "/api/cms/a/page", false), "refuse");

  // Fermé : page pour les documents, 503 JSON pour le reste.
  assert.equal(d("closed", "GET", "/", false), "page");
  assert.equal(d("closed", "GET", "/r/chez-a/menu", false), "page");
  assert.equal(d("closed", "GET", "/api/me", false), "refuse");
  assert.equal(d("closed", "POST", "/platform", false), "refuse");

  // Toujours accessibles : santé, connexion, console Super Admin.
  for (const path of ["/api/health", "/api/csp-report", "/connexion", "/connexion/confirmation", "/auth/session", "/platform/admin", "/api/platform/admin/maintenance", "/_next/data/x.json"])
    assert.equal(d("closed", "POST", path, false), "pass", path);
  assert.equal(d("closed", "GET", "/connexionx", false), "page");
  assert.equal(d("closed", "GET", "/platform/administration", false), "page");

  // Laissez-passer du Super Admin.
  assert.equal(d("closed", "POST", "/api/store/a/orders", true), "pass");
});

test("maintenance : laissez-passer signé et limité dans le temps", () => {
  const now = Date.UTC(2026, 11, 13, 12);
  const token = createBypassToken(SECRET, now)!;
  assert.ok(verifyBypassToken(token, SECRET, now));
  assert.ok(verifyBypassToken(token, SECRET, now + 11 * 3600_000));
  assert.equal(verifyBypassToken(token, SECRET, now + 13 * 3600_000), false, "expiré");
  assert.equal(verifyBypassToken(token, "y".repeat(40), now), false, "autre secret");
  const [expires, signature] = token.split(".");
  assert.equal(verifyBypassToken(`${Number(expires) + 9999}.${signature}`, SECRET, now), false, "date modifiée");
  assert.equal(verifyBypassToken("n'importe quoi", SECRET, now), false);
  assert.equal(verifyBypassToken(undefined, SECRET, now), false);
  assert.equal(createBypassToken("court", now), null, "secret trop court");
  assert.equal(verifyBypassToken(token, undefined, now), false);
});

test("maintenance : surcharge par variable d'environnement", () => {
  assert.equal(environmentOverride({}), null);
  assert.equal(environmentOverride({ MAINTENANCE_MODE: "peut-être" }), null);
  const forced = environmentOverride({ MAINTENANCE_MODE: " CLOSED ", MAINTENANCE_MESSAGE: "Retour à 7 h" })!;
  assert.equal(forced.mode, "closed");
  assert.equal(forced.message, "Retour à 7 h");
  assert.equal(forced.source, "environment");
});

test("maintenance : page autonome et annonce", () => {
  const html = maintenancePage({ ...OPEN, mode: "closed", message: `<script>alert("x")</script>` }, "abc123");
  assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"), "message échappé");
  assert.ok(!html.includes(`<script>alert`));
  assert.ok(html.includes(`<style nonce="abc123">`) && html.includes(`<script nonce="abc123">`));
  assert.ok(!/(src|href)="https?:/.test(html), "aucune ressource externe");

  const now = Date.UTC(2026, 11, 13, 12);
  const announced = { ...OPEN, announcement: "Maintenance dimanche" };
  assert.equal(announcementVisible(OPEN, now), false);
  assert.equal(announcementVisible(announced, now), true);
  assert.equal(announcementVisible({ ...announced, plannedAt: new Date(now + 86400_000).toISOString() }, now), true);
  assert.equal(announcementVisible({ ...announced, plannedAt: new Date(now - 2 * 3600_000).toISOString() }, now), false);
});

test("maintenance : état en base, réservé au Super Admin et journalisé", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile("database/migrations/001_core.sql", "utf8"));
    await migrate(db);
    await db.exec(
      "CREATE ROLE maintenance_app NOLOGIN; GRANT USAGE ON SCHEMA public,app TO maintenance_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO maintenance_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO maintenance_app; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO maintenance_app;",
    );
    const as = <T>(who: string, fn: (tx: DB) => Promise<T>) =>
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE maintenance_app");
        await tx.query("SELECT set_config('app.user_id',$1,true)", [who]);
        return fn(tx);
      });
    const ADMIN = "oidc:admin";
    const CLIENT = "oidc:client";
    await as(ADMIN, (tx) => tx.query("SELECT app.ensure_profile($1,'Mat','mat75.deff@gmail.com')", [ADMIN]));
    await as(CLIENT, (tx) => tx.query("SELECT app.ensure_profile($1,'Client','client@example.test')", [CLIENT]));

    const initial = await as(CLIENT, readMaintenance);
    assert.equal(initial.mode, "open");
    assert.equal(initial.source, "database");

    // Le rôle applicatif ne touche pas la table directement, et un client ne change pas l'état.
    await assert.rejects(as(CLIENT, (tx) => tx.query("UPDATE app.platform_maintenance SET mode='closed'")), /permission/i);
    await assert.rejects(as(CLIENT, (tx) => writeMaintenance(tx, { mode: "closed" })), /Super Admin requis/);
    await assert.rejects(as(ADMIN, (tx) => tx.query("SELECT app.set_maintenance('ferme', null, null, null)")), /inconnu/);

    await as(ADMIN, (tx) =>
      writeMaintenance(tx, { mode: "closed", message: "  Retour à 7 h  ", announcement: "", plannedAt: "2026-12-14T05:00:00.000Z" }),
    );
    const closed = await as(CLIENT, readMaintenance);
    assert.equal(closed.mode, "closed");
    assert.equal(closed.message, "Retour à 7 h");
    assert.equal(closed.announcement, null);
    assert.equal(closed.plannedAt, "2026-12-14T05:00:00.000Z");
    assert.equal(closed.updatedBy, ADMIN);

    await as(ADMIN, (tx) => writeMaintenance(tx, { mode: "open" }));
    const journal = await db.query<{ actor: string; mode: string }>("SELECT actor, mode FROM app.platform_maintenance_journal ORDER BY id");
    assert.deepEqual(journal.rows, [
      { actor: ADMIN, mode: "closed" },
      { actor: ADMIN, mode: "open" },
    ]);

    // Rejouer la migration ne remet pas l'état à zéro.
    await as(ADMIN, (tx) => writeMaintenance(tx, { mode: "read_only" }));
    await db.exec(await readFile("database/migrations/220_platform_maintenance.sql", "utf8"));
    assert.equal((await as(CLIENT, readMaintenance)).mode, "read_only");
  } finally {
    await db.close();
  }
});
