import { NextRequest, NextResponse } from "next/server";
import { getDb, productionEnabled } from "@/infrastructure/database/db";
import { SITE_HEADER } from "@/features/seo/locale";
import {
  contentSecurityPolicy,
  createNonce,
  CSP_REPORT_PATH,
  cspHeaderName,
  cspMode,
  isSitePath,
  NONCE_HEADER,
} from "@/lib/security/csp";
import {
  BYPASS_COOKIE,
  maintenanceDecision,
  maintenancePage,
  RETRY_AFTER_SECONDS,
  verifyBypassToken,
  DEFAULT_MESSAGE,
} from "@/infrastructure/maintenance/policy";
import { currentMaintenance } from "@/infrastructure/maintenance/state";
type PageSecurity = { nonce: string; header: string; policy: string } | null;
/** Request headers forwarded to the app: site and nonce headers are always set by us, never by the client. */
function forwarded(
  req: NextRequest,
  restaurant: string | null,
  security: PageSecurity,
) {
  // Nothing to set or strip: forward the request untouched.
  if (
    !restaurant &&
    !security &&
    !req.headers.has(SITE_HEADER) &&
    !req.headers.has(NONCE_HEADER)
  )
    return undefined;
  const headers = new Headers(req.headers);
  headers.delete(SITE_HEADER);
  headers.delete(NONCE_HEADER);
  if (restaurant) headers.set(SITE_HEADER, restaurant);
  if (security) {
    headers.set(NONCE_HEADER, security.nonce);
    // Next.js extracts the nonce from this request header for its own scripts.
    headers.set(security.header, security.policy);
  }
  return { request: { headers } };
}
function sitePath(pathname: string) {
  const m = pathname.match(/^\/r\/([^/]+)/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}
type DomainResolution = { restaurant: string | null; primary: string | null; at: number };
const domainCache = new Map<string, DomainResolution>();
const DOMAIN_TTL = 60_000;

async function resolveDomain(host: string) {
  const cached = domainCache.get(host);
  if (cached && Date.now() - cached.at < DOMAIN_TTL) return cached;
  const { rows } = await (await getDb()).query<{ restaurant: string | null; primary: string | null }>(
    "SELECT d.r AS restaurant,app.primary_domain(d.r) AS primary FROM (SELECT app.resolve_domain($1) AS r) d",
    [host],
  );
  const entry = { restaurant: rows[0]?.restaurant ?? null, primary: rows[0]?.primary ?? null, at: Date.now() };
  domainCache.set(host, entry);
  return entry;
}

/** API responses are not documents: next.config.ts gives them a fixed baseline. */
function pageSecurity(req: NextRequest, tenantHost: boolean): PageSecurity {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/api/")) return null;
  const nonce = createNonce();
  return {
    nonce,
    header: cspHeaderName(cspMode(process.env.CSP_MODE)),
    policy: contentSecurityPolicy({
      nonce,
      kind: tenantHost || isSitePath(pathname) ? "site" : "platform",
      dev: process.env.NODE_ENV === "development",
    }),
  };
}
export async function proxy(req: NextRequest) {
  const host = new URL(
    `http://${req.headers.get("host") || req.nextUrl.host}`,
  ).hostname.toLowerCase();
  const app = new URL(process.env.APP_URL || "http://localhost:3000");
  const tenantHost = productionEnabled() && host !== app.hostname;
  const security = pageSecurity(req, tenantHost);
  const response =
    (await maintenance(req, security)) ??
    (await route(req, host, app, security));
  if (security) response.headers.set(security.header, security.policy);
  return response;
}
/** Mode maintenance : avant tout le reste, sur la plateforme comme sur les sites des établissements. */
async function maintenance(req: NextRequest, security: PageSecurity) {
  const state = await currentMaintenance();
  if (state.mode === "open") return null;
  const bypass = verifyBypassToken(
    req.cookies.get(BYPASS_COOKIE)?.value,
    process.env.SESSION_SECRET,
  );
  const decision = maintenanceDecision(
    state.mode,
    req.method,
    req.nextUrl.pathname,
    bypass,
  );
  if (decision === "pass") return null;
  const headers = {
    "Retry-After": String(RETRY_AFTER_SECONDS),
    "Cache-Control": "no-store",
  };
  if (decision === "page")
    return new NextResponse(maintenancePage(state, security?.nonce), {
      status: 503,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  return NextResponse.json(
    {
      error:
        state.mode === "read_only"
          ? "Maintenance en cours : consultation seulement, les modifications sont suspendues quelques minutes."
          : state.message || DEFAULT_MESSAGE,
      maintenance: state.mode,
    },
    { status: 503, headers },
  );
}
async function route(
  req: NextRequest,
  host: string,
  app: URL,
  security: PageSecurity,
) {
  const { pathname, search } = req.nextUrl;
  if (!productionEnabled() || pathname === "/api/health")
    return NextResponse.next(forwarded(req, sitePath(pathname), security));
  if (pathname === CSP_REPORT_PATH) return NextResponse.next();
  if (host === app.hostname)
    return NextResponse.next(forwarded(req, sitePath(pathname), security));
  try {
    const resolved = await resolveDomain(host);
    const r = resolved.restaurant;
    if (!r) return new NextResponse("Domaine non configuré.", { status: 404 });
    // Secondary verified domains send visitors and crawlers to the primary one.
    const primary = resolved.primary;
    if (primary && primary !== host && !pathname.startsWith("/api/"))
      return NextResponse.redirect(
        `${app.protocol}//${primary}${pathname}${search}`,
        308,
      );
    if (pathname === `/r/${r}` || pathname.startsWith(`/r/${r}/`))
      return NextResponse.next(forwarded(req, r, security));
    if (pathname.startsWith("/r/"))
      return new NextResponse("Établissement non autorisé.", { status: 403 });
    if (/^\/(restaurant|commerce|platform|dashboard)(\/|$)/.test(pathname))
      return NextResponse.redirect(
        new URL(`/commerce/${r}`, process.env.APP_URL),
      );
    // Collecteur d’audience : l’établissement est résolu côté serveur à partir de ce domaine.
    if (pathname === "/api/analytics/collect")
      return NextResponse.next(forwarded(req, null, security));
    const tenantApi = pathname.match(
      /^\/api\/(?:store|cms|ops-security|restaurants)\/([^/]+)/,
    );
    if (
      pathname.startsWith("/api/") &&
      (!tenantApi || decodeURIComponent(tenantApi[1]) !== r)
    )
      return new NextResponse("Établissement non autorisé.", { status: 403 });
    if (
      pathname.startsWith("/api/") ||
      pathname.startsWith("/_next/") ||
      pathname.startsWith("/q/") ||
      pathname === "/source"
    )
      return NextResponse.next(forwarded(req, null, security));
    if (pathname.startsWith("/auth/")) {
      return NextResponse.redirect(
        new URL(
          `/auth/login?returnTo=${encodeURIComponent(`/r/${r}/account`)}`,
          process.env.APP_URL,
        ),
      );
    }
    return NextResponse.rewrite(
      new URL(`/r/${r}${pathname === "/" ? "" : pathname}${search}`, req.url),
      forwarded(req, r, security),
    );
  } catch {
    return new NextResponse("Site temporairement indisponible.", {
      status: 503,
    });
  }
}
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|cms/|fonts/|favicon.ico|icon.svg|sw.js|manifest.webmanifest).*)",
  ],
};
