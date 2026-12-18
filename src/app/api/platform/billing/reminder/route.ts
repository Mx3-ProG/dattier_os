import { NextRequest } from "next/server";
import { authenticated, assertOrigin, json, failure } from "@/features/platform/http";
import { planBillingReady } from "@/features/platform/plan-billing";
import { one } from "@/infrastructure/database/db";
export const runtime="nodejs";
export async function POST(req:NextRequest) {
  try {
    await assertOrigin(req);

    return json(await authenticated(undefined, async db => ({
      ...await one<{organization:string|null; name:string|null}>(db,
        "WITH due AS MATERIALIZED (SELECT app.claim_billing_reminder() AS organization) SELECT due.organization,o.name FROM due LEFT JOIN organizations o ON o.id=due.organization"),
      billingReady: planBillingReady(),
    })));
  }catch(e){return failure(e);}
}
