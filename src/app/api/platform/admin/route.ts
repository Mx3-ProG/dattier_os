import { withRequestContext } from "@/features/ops-security/context";
import { NextRequest } from "next/server";
import { authenticated, assertOrigin, readBody, json, failure } from "@/features/platform/http";
import { getSuperAdminDashboard, performSuperAdminAction } from "@/features/admin/service";
import { adminDirectory, consoleActionSchema, performConsoleAction } from "@/features/admin/console";
import { createPlatformUser, createUserSchema } from "@/features/admin/create-user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function routeGET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    if (url.searchParams.get("view") === "directory")
      return json(await authenticated(undefined, (db, user) => adminDirectory(db, user)));
    const opts = {
      usersPage: Number(url.searchParams.get("usersPage") || "1"),
      sitesPage: Number(url.searchParams.get("sitesPage") || "1"),
      logsPage: Number(url.searchParams.get("logsPage") || "1"),
      pageSize: Number(url.searchParams.get("pageSize") || "25"),
    };
    return json(
      await authenticated(undefined, async (db, user) => {
        return getSuperAdminDashboard(db, user, opts);
      }),
    );
  } catch (e) {
    return failure(e);
  }
}

async function routePOST(req: NextRequest) {
  try {
    await assertOrigin(req);
    const body = await readBody(req);
    return json(
      await authenticated(undefined, async (db, user) => {
        const type = (body as { type?: unknown } | null)?.type;
        if (typeof type === "string" && consoleActionSchema.options.some(option => option.shape.type.value === type))
          return performConsoleAction(db, user, consoleActionSchema.parse(body));
        if (type === "createUser")
          return createPlatformUser(db, user, createUserSchema.parse(body));
        return performSuperAdminAction(db, user, body);
      }),
    );
  } catch (e) {
    return failure(e);
  }
}

export const GET = withRequestContext("/api/platform/admin", routeGET);
export const POST = withRequestContext("/api/platform/admin", routePOST);
