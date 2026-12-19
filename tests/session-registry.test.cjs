const root = process.cwd();
const load = (n) => require(require.resolve(n, { paths: [root] }));
const jar = new Map();
load("next/headers").cookies = async () => ({
  set: (k, v) => jar.set(k, { value: v }),
  get: (k) => jar.get(k),
  delete: (k) => jar.delete(k),
});
Object.assign(process.env, {
  DATABASE_URL: "test",
  ATACUISINE_DEMO: "false",
  APP_URL: "https://example.test",
  SESSION_SECRET: "x".repeat(48),
  SUPABASE_URL: "https://example.test",
  SUPABASE_PUBLISHABLE_KEY: "test",
});
const { PGlite } = load("@electric-sql/pglite");
const { databaseContext } = require(
  root + "/src/infrastructure/database/context.ts",
);
const { POST } = require(root + "/src/app/auth/session/route.ts");
const { oidcActor, logout } = require(
  root + "/src/infrastructure/auth/oidc.ts",
);
const { test } = require("node:test");
const assert = require("node:assert/strict");
test("Login with and without session registry", async () => {
  const db = new PGlite();
  await db.exec(
    require("fs").readFileSync("database/migrations/001_core.sql", "utf8"),
  );
  await require(root + "/src/infrastructure/database/migrate.ts").migrate(db);
  const transaction = (fn) =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('app.user_id',$1,true)", [
        databaseContext.getStore().userId,
      ]);
      return fn(tx);
    });
  global.atacuisineDb = Promise.resolve({
    transaction,
    query: (...args) => transaction((tx) => tx.query(...args)),
  });
  global.fetch = async () =>
    Response.json({
      id: "abc",
      email: "test@gmail.com",
      email_confirmed_at: "today",
    });
  const accessToken =
    "header." +
    Buffer.from(
      JSON.stringify({ sub: "abc", amr: [{ method: "otp" }] }),
    ).toString("base64url") +
    ".signature";
  const login = () =>
    POST(
      new Request("https://example.test/auth/session", {
        method: "POST",
        headers: { origin: "https://example.test" },
        body: JSON.stringify({ accessToken }),
      }),
    );
  try {
    assert.equal((await login()).status, 200);
    assert.equal((await oidcActor()).registered, true);
    await db.exec("DELETE FROM sessions");
    await assert.rejects(oidcActor());
    await db.exec("DROP FUNCTION app.identity_session(text,text,timestamptz)");
    await assert.rejects(oidcActor());
    assert.equal((await login()).status, 200);
    assert.equal((await oidcActor()).registered, false);
    await logout();
    await assert.rejects(oidcActor());
    assert.equal((await login()).status, 200);
    await db.exec("UPDATE profiles SET status='suspended'");
    await assert.rejects(oidcActor());
  } finally {
    await db.close();
  }
});
