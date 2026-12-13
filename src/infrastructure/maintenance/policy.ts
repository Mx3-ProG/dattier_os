import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Mode maintenance de toute la plateforme (sites des établissements compris).
 * - open : fonctionnement normal.
 * - read_only : les pages restent visibles, toute écriture est refusée (503).
 * - closed : page de maintenance pour tout le monde, sauf le Super Admin.
 * Ce fichier ne dépend ni de Next ni de la base : le proxy et les tests l'utilisent tels quels.
 */
export const MAINTENANCE_MODES = ["open", "read_only", "closed"] as const;
export type MaintenanceMode = (typeof MAINTENANCE_MODES)[number];

export type MaintenanceState = {
  mode: MaintenanceMode;
  message: string | null;
  announcement: string | null;
  plannedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  /** environment : MAINTENANCE_MODE impose l'état (secours quand la base est injoignable). */
  source: "database" | "environment" | "default";
};

export const OPEN: MaintenanceState = {
  mode: "open",
  message: null,
  announcement: null,
  plannedAt: null,
  updatedAt: null,
  updatedBy: null,
  source: "default",
};

export const isMaintenanceMode = (value: unknown): value is MaintenanceMode =>
  typeof value === "string" && (MAINTENANCE_MODES as readonly string[]).includes(value);

/** MAINTENANCE_MODE=open|read_only|closed (et MAINTENANCE_MESSAGE) l'emportent sur la base. */
export function environmentOverride(env: Record<string, string | undefined> = process.env): MaintenanceState | null {
  const mode = env.MAINTENANCE_MODE?.trim().toLowerCase();
  if (!mode || !isMaintenanceMode(mode)) return null;
  return { ...OPEN, mode, message: env.MAINTENANCE_MESSAGE?.trim() || null, source: "environment" };
}

/** Toujours servis : santé, rapports CSP, connexion et console Super Admin (qui vérifient elles-mêmes l'accès). */
const ALWAYS = [/^\/api\/health$/, /^\/api\/csp-report$/, /^\/_next\//, /^\/connexion(\/|$)/, /^\/auth\//, /^\/platform\/admin(\/|$)/, /^\/api\/platform\/admin(\/|$)/];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type MaintenanceDecision = "pass" | "page" | "refuse";

/** page : page HTML de maintenance ; refuse : réponse JSON 503 (API, formulaires, webhooks rejoués plus tard). */
export function maintenanceDecision(mode: MaintenanceMode, method: string, pathname: string, bypass: boolean): MaintenanceDecision {
  if (mode === "open" || bypass || ALWAYS.some((rule) => rule.test(pathname))) return "pass";
  const safe = SAFE_METHODS.has(method.toUpperCase());
  if (mode === "read_only") return safe ? "pass" : "refuse";
  return safe && !pathname.startsWith("/api/") ? "page" : "refuse";
}

/* Laissez-passer du Super Admin pendant une fermeture : cookie signé avec SESSION_SECRET,
   vérifiable dans le proxy sans base de données (utile pendant un déménagement de base). */
export const BYPASS_COOKIE = "studio_maintenance_bypass";
export const BYPASS_TTL_SECONDS = 12 * 3600;

function bypassSignature(expires: number, secret: string) {
  return createHmac("sha256", secret).update(`maintenance-bypass:${expires}`).digest("base64url");
}

export function createBypassToken(secret: string | undefined, now = Date.now()) {
  if (!secret || secret.length < 32) return null;
  const expires = Math.floor(now / 1000) + BYPASS_TTL_SECONDS;
  return `${expires}.${bypassSignature(expires, secret)}`;
}

export function verifyBypassToken(token: string | undefined, secret: string | undefined, now = Date.now()) {
  if (!token || !secret || secret.length < 32) return false;
  const [raw, signature] = token.split(".");
  const expires = Number(raw);
  if (!Number.isSafeInteger(expires) || !signature || expires * 1000 < now) return false;
  const expected = Buffer.from(bypassSignature(expires, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Une annonce reste affichée jusqu'à une heure après l'heure prévue. */
export function announcementVisible(state: MaintenanceState, now = Date.now()) {
  if (!state.announcement) return false;
  return !state.plannedAt || Date.parse(state.plannedAt) > now - 3600_000;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const RETRY_AFTER_SECONDS = 300;
export const DEFAULT_MESSAGE = "Nous effectuons une opération de maintenance. Le service revient dans quelques minutes.";

/** Page autonome : aucune ressource externe, aucune base, aucun rendu React. */
export function maintenancePage(state: MaintenanceState, nonce?: string) {
  const message = escapeHtml(state.message || DEFAULT_MESSAGE);
  const nonceAttr = nonce ? ` nonce="${escapeHtml(nonce)}"` : "";
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Maintenance en cours</title>
<style${nonceAttr}>
  :root { color-scheme: light dark; --bg: #f6f4ef; --card: #fff; --text: #1c1b19; --muted: #6b675f; --accent: #b4582a; }
  @media (prefers-color-scheme: dark) { :root { --bg: #151412; --card: #1f1d1a; --text: #f2efe9; --muted: #a8a299; --accent: #e08a5c; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    background: var(--bg); color: var(--text); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 480px; width: 100%; background: var(--card); border-radius: 16px; padding: 40px 32px;
    box-shadow: 0 1px 2px rgb(0 0 0 / .06), 0 12px 32px rgb(0 0 0 / .06); text-align: center; }
  .icon { width: 56px; height: 56px; margin: 0 auto 20px; border-radius: 50%; display: grid; place-items: center;
    background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }
  h1 { margin: 0 0 12px; font-size: 1.5rem; letter-spacing: -0.01em; }
  p { margin: 0; color: var(--muted); }
  .retry { margin-top: 24px; font-size: .875rem; }
</style>
</head>
<body>
<main>
  <div class="icon" aria-hidden="true">
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
  </div>
  <h1>Maintenance en cours</h1>
  <p>${message}</p>
  <p class="retry">Cette page se rechargera d'elle-même dans quelques minutes.</p>
</main>
<script${nonceAttr}>setTimeout(function () { location.reload(); }, 60000);</script>
</body>
</html>`;
}
