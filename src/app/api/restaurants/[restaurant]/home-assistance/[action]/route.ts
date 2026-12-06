import { homeFailure } from "@/features/home-assistance/public";
import { NextRequest } from "next/server";
import {
  homeCatalog,
  homeQuote,
  homeBook,
  customerSlots,
  homeOperations,
  homeOperationsState,
  homeCheckout,
  homeRefund,
  homeCalendar,
  homeInvoice,
  homeExport,
  homeDataExport,
} from "@/features/home-assistance/public";
import { assertOrigin, json, readBody } from "@/features/platform/public";
export const runtime = "nodejs";
type Context = { params: Promise<{ restaurant: string; action: string }> };
export async function GET(req: NextRequest, c: Context) {
  try {
    const { restaurant, action } = await c.params;
    if (action === "calendar")
      return new Response(
        await homeCalendar(
          restaurant,
          req.nextUrl.searchParams.get("visitId") ?? "",
        ),
        {
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": "attachment; filename=intervention.ics",
            "Cache-Control": "private, no-store",
          },
        },
      );
    if (action === "invoice")
      return new Response(
        new Uint8Array(
          await homeInvoice(
            restaurant,
            req.nextUrl.searchParams.get("visitId") ?? "",
          ),
        ),
        {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": "attachment; filename=facture.pdf",
            "Cache-Control": "private, no-store",
          },
        },
      );
    if (action === "export")
      return new Response(await homeExport(restaurant), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": "attachment; filename=interventions.csv",
          "Cache-Control": "private, no-store",
        },
      });
    if (action === "export-me")
      return new Response(
        JSON.stringify(await homeDataExport(restaurant), null, 2),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition":
              "attachment; filename=home-assistance-mes-donnees.json",
            "Cache-Control": "private, no-store",
          },
        },
      );
    if (action === "catalog") return json(await homeCatalog(restaurant));
    if (action === "operations")
      return json(await homeOperationsState(restaurant));
    if (action === "slots")
      return json(
        await customerSlots(
          restaurant,
          Object.fromEntries(req.nextUrl.searchParams),
        ),
      );
    return json({ error: { message: "Introuvable." } }, 404);
  } catch (e) {
    return homeFailure(e);
  }
}
export async function POST(req: NextRequest, c: Context) {
  try {
    await assertOrigin(req);
    const { restaurant, action } = await c.params;
    const body = await readBody(req);
    if (action === "quote") return json(await homeQuote(restaurant, body));
    if (action === "book") return json(await homeBook(restaurant, body));
    if (action === "operations")
      return json(await homeOperations(restaurant, body));
    if (action === "checkout")
      return json(await homeCheckout(restaurant, body));
    if (action === "refund") return json(await homeRefund(restaurant, body));
    return json({ error: { message: "Introuvable." } }, 404);
  } catch (e) {
    return homeFailure(e);
  }
}
