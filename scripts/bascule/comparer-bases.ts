/* Compare l'ancienne et la nouvelle base de production, en lecture seule.
   Lancé par « scripts/bascule/bascule.sh controler » qui demande les chaînes sans écho.
   Option --rapide : nombres de lignes seulement, sans empreinte du contenu.
   Code de sortie 1 s'il y a une différence. */
import { Client } from "pg";

const urls = { ancienne: process.env.ANCIENNE_DB_URL, nouvelle: process.env.NOUVELLE_DB_URL };
if (!urls.ancienne || !urls.nouvelle) throw new Error("ANCIENNE_DB_URL et NOUVELLE_DB_URL requis.");
const quick = process.argv.includes("--rapide");

type Snapshot = Map<string, string>;

async function snapshot(url: string): Promise<Snapshot> {
  const client = new Client({ connectionString: url });
  await client.connect();
  const out: Snapshot = new Map();
  const one = async (key: string, sql: string) => {
    const { rows } = await client.query(sql);
    out.set(key, String(Object.values(rows[0] ?? {})[0] ?? ""));
  };
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    // Valeurs identiques des deux côtés, et erreur plutôt que lignes masquées par RLS.
    await client.query("SET LOCAL row_security = off");
    await client.query("SET LOCAL TimeZone = 'UTC'");
    await client.query("SET LOCAL DateStyle = 'ISO, YMD'");
    await client.query("SET LOCAL extra_float_digits = 1");

    await one("migrations appliquées", "SELECT string_agg(version::text, ',' ORDER BY version) FROM public.schema_versions");
    await one("comptes Auth", "SELECT count(*) FROM auth.users");
    await one("comptes Auth (identifiants)", "SELECT md5(coalesce(string_agg(id::text, ',' ORDER BY id), '')) FROM auth.users");
    await one("comptes Auth confirmés", "SELECT count(*) FROM auth.users WHERE email_confirmed_at IS NOT NULL");
    await one("identités Auth", "SELECT count(*) FROM auth.identities");
    await one(
      "rôles atacuisine_*",
      `SELECT string_agg(format('%s[login=%s,super=%s,bypassrls=%s,membre de=%s]', r.rolname, r.rolcanlogin, r.rolsuper, r.rolbypassrls,
         coalesce((SELECT string_agg(g.rolname, '+' ORDER BY g.rolname) FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE m.member = r.oid), '-')),
         ' ' ORDER BY r.rolname)
       FROM pg_roles r WHERE r.rolname LIKE 'atacuisine\\_%'`,
    );
    await one("rôles en lecture seule forcée", "SELECT count(*) FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname LIKE 'atacuisine\\_%' AND array_to_string(s.setconfig, ',') LIKE '%default_transaction_read_only%'");
    await one("tables sans RLS", "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public','app') AND c.relkind = 'r' AND NOT c.relrowsecurity");
    await one("politiques RLS", "SELECT count(*) FROM pg_policies WHERE schemaname IN ('public','app')");
    await one("fonctions", "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','app')");
    await one("déclencheurs", "SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public','app') AND NOT t.tgisinternal");
    await one(
      "droits sur les tables",
      "SELECT md5(coalesce(string_agg(format('%s.%s:%s:%s', table_schema, table_name, grantee, privilege_type), ',' ORDER BY 1), '')) FROM information_schema.role_table_grants WHERE table_schema IN ('public','app') AND grantee LIKE 'atacuisine\\_%'",
    );
    const sequences = await client.query(
      "SELECT format('%I.%I', schemaname, sequencename) AS name, coalesce(last_value, 0)::text AS value FROM pg_sequences WHERE schemaname IN ('public','app')",
    );
    for (const s of sequences.rows) out.set(`séquence ${s.name}`, s.value);

    const tables = await client.query(
      "SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname IN ('public','app') ORDER BY 1",
    );
    for (const { name } of tables.rows) {
      const { rows } = await client.query(
        quick
          ? `SELECT count(*)::text AS n, '' AS h FROM ${name}`
          : `SELECT count(*)::text AS n, md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text COLLATE "C"), '')) AS h FROM ${name} t`,
      );
      out.set(`table ${name}`, quick ? rows[0].n : `${rows[0].n} lignes · ${rows[0].h.slice(0, 12)}`);
    }
    await client.query("ROLLBACK");
  } finally {
    await client.end();
  }
  return out;
}

const [before, after] = await Promise.all([snapshot(urls.ancienne), snapshot(urls.nouvelle)]);
const keys = [...new Set([...before.keys(), ...after.keys()])];
// Le gel de l'ancienne base est attendu pendant la bascule : information, pas différence.
const FROZEN = "rôles en lecture seule forcée";
const diffs = keys.filter((k) => k !== FROZEN && before.get(k) !== after.get(k));
const tables = keys.filter((k) => k.startsWith("table ")).length;

for (const k of keys.filter((k) => k !== FROZEN && !k.startsWith("table ") && !k.startsWith("séquence "))) {
  const same = before.get(k) === after.get(k);
  const shown = k === "migrations appliquées" ? `dernière ${before.get(k)?.split(",").at(-1)}` : before.get(k);
  console.log(`${same ? "✔" : "✖"} ${k} : ${same ? shown : `ancienne ${before.get(k) ?? "absent"} / nouvelle ${after.get(k) ?? "absent"}`}`);
}
console.log(`${diffs.some((k) => k.startsWith("table ")) ? "✖" : "✔"} ${tables} tables comparées (${quick ? "nombre de lignes" : "nombre de lignes et contenu"})`);
for (const k of diffs.filter((k) => k.startsWith("table ") || k.startsWith("séquence ")))
  console.log(`   ✖ ${k} : ancienne ${before.get(k) ?? "absente"} / nouvelle ${after.get(k) ?? "absente"}`);

console.log(`ℹ ancienne base ${before.get(FROZEN) === "0" ? "non gelée" : "gelée (lecture seule)"}`);
if (after.get(FROZEN) !== "0")
  console.log("✖ La nouvelle base a des rôles en lecture seule : l'application ne pourra pas y écrire.");
console.log(diffs.length ? `\n${diffs.length} différence(s). Normal pendant une répétition si la prod a bougé ; pas pendant la bascule.` : "\nBases identiques.");
process.exitCode = diffs.length || after.get(FROZEN) !== "0" ? 1 : 0;
