import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withRequestContext } from "@/features/ops-security/context";
import { authenticated, assertOrigin, readBody, failure } from "@/features/platform/http";
import { assertSuperAdmin } from "@/features/admin/public";
import { appOrigin } from "@/infrastructure/auth/oidc";
import {
  BYPASS_COOKIE,
  BYPASS_TTL_SECONDS,
  createBypassToken,
  environmentOverride,
  MAINTENANCE_MODES,
} from "@/infrastructure/maintenance/policy";
import { readMaintenance, writeMaintenance } from "@/infrastructure/maintenance/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.object({
  mode: z.enum(MAINTENANCE_MODES),
  message: z.string().max(500).nullish(),
  announcement: z.string().max(300).nullish(),
  plannedAt: z.iso.datetime({ offset: true }).nullish(),
});

/** Réponse du Super Admin : état en base, surcharge éventuelle, et laissez-passer pour une fermeture. */
function respond(body: unknown) {
  const response = NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  const token = createBypassToken(process.env.SESSION_SECRET);
  if (token)
    response.cookies.set(BYPASS_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: appOrigin().startsWith("https:"),
      path: "/",
      maxAge: BYPASS_TTL_SECONDS,
    });
  return response;
}

async function routeGET() {
  try {
    const stored = await authenticated(undefined, async (db, user) => {
      await assertSuperAdmin(db, user);
      return readMaintenance(db);
    });
    return respond({ stored, override: environmentOverride() });
  } catch (e) {
    return failure(e);
  }
}

async function routePOST(req: NextRequest) {
  try {
    await assertOrigin(req);
    const input = inputSchema.parse(await readBody(req, 4000));
    const stored = await authenticated(undefined, async (db, user) => {
      await assertSuperAdmin(db, user);
      await writeMaintenance(db, input);
      return readMaintenance(db);
    });
    return respond({ stored, override: environmentOverride() });
  } catch (e) {
    return failure(e);
  }
}

export const GET = withRequestContext("/api/platform/admin/maintenance", routeGET);
export const POST = withRequestContext("/api/platform/admin/maintenance", routePOST);
