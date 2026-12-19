import { withRequestContext } from "@/features/ops-security/context";
import { NextResponse } from "next/server";
import { productionEnabled, getDb } from "@/infrastructure/database/db";
export const dynamic = "force-dynamic";
async function routeGET(req: Request) {
  try {
    const status = await (
      await getDb()
    ).query<{ ready: boolean }>("SELECT app.health_ready() AS ready");
    if (!status.rows[0]?.ready) throw new Error("Migration requise.");
    if (productionEnabled() && new URL(req.url).searchParams.get("check") === "session") {
      const flags = await (await getDb()).query<{profile:boolean; registry:boolean}>(
        `SELECT has_function_privilege(current_user,to_regprocedure('app.ensure_profile(text,text,text)'),'EXECUTE') AS profile,
                has_function_privilege(current_user,to_regprocedure('app.identity_session(text,text,timestamptz)'),'EXECUTE') AS registry`,
      );
      const issue = (process.env.SESSION_SECRET?.length ?? 0) < 32 ? "signature" :
        !flags.rows[0]?.profile ? "profile" : null;
      if (issue) return NextResponse.json({status:"unavailable", issue}, {status:503,headers:{"Cache-Control":"no-store"}});
      return NextResponse.json({status:"ok",check:"session", mode:flags.rows[0].registry ? "registered" : "short-lived"}, {headers:{"Cache-Control":"no-store"}});
    }
    return NextResponse.json(
      { status: "ok" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ status: "unavailable" }, { status: 503 });
  }
}

export const GET = withRequestContext("/api/health", routeGET);
