import { one, rows, type DB } from "@/infrastructure/database/db";
import { billingAction, billingActionSchema } from "@/features/billing/public";
import type { Actor } from "@/infrastructure/auth/session";
/** Une facture par client et mois, avec chaque visite en ligne distincte. Verrou par établissement/mois. */
export async function draftMonthlyInvoices(
  db: DB,
  restaurant: string,
  user: Actor,
  month: string,
  rateId: string | null,
) {
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    `home-billing:${restaurant}:${month}`,
  ]);
  const config = (
    await rows<{ timezone: string }>(
      db,
      "SELECT timezone FROM home_settings WHERE restaurant_id=$1",
      [restaurant],
    )
  )[0];
  const visits = await rows<{
    id: string;
    customer_id: string;
    customer_name: string;
    address: string;
    service_name: string;
    starts_at: string;
    billable_cents: number;
  }>(
    db,
    `SELECT v.id,b.customer_id,c.name AS customer_name,b.address,v.service_name,v.starts_at,v.billable_cents FROM home_visits v JOIN home_beneficiaries b ON b.id=v.beneficiary_id AND b.restaurant_id=v.restaurant_id JOIN customers c ON c.id=b.customer_id AND c.restaurant_id=b.restaurant_id WHERE v.restaurant_id=$1 AND to_char(v.starts_at AT TIME ZONE $3,'YYYY-MM')=$2 AND v.status='completed' AND v.validated_minutes IS NOT NULL AND v.invoice_id IS NULL AND v.billable_cents>0 ORDER BY b.customer_id,v.starts_at FOR UPDATE OF v`,
    [restaurant, month, config?.timezone ?? "Europe/Madrid"],
  );
  const groups = Map.groupBy(visits, (v) => v.customer_id);
  let count = 0;
  for (const batch of groups.values()) {
    for (let offset = 0; offset < batch.length; offset += 100) {
      const group = batch.slice(offset, offset + 100);
      const first = group[0];
      const draft = billingActionSchema.parse({
        action: "draft",
        customerName: first.customer_name,
        customerAddress: first.address,
        customerSiren: null,
        customerVat: null,
        isBusiness: false,
        note: `Prestations à domicile — ${month}`,
        serviceDate: new Date(group.at(-1)!.starts_at)
          .toISOString()
          .slice(0, 10),
        lines: group.map((v) => ({
          label: `${v.service_name} — ${new Date(v.starts_at).toLocaleDateString("fr-FR", { timeZone: config?.timezone ?? "Europe/Madrid" })}`,
          quantity: 1,
          unitGross: v.billable_cents,
          rateId,
        })),
      });
      const invoice = (await billingAction(db, restaurant, user, draft)) as {
        id: string;
      };
      for (const visit of group)
        await db.query(
          "UPDATE home_visits SET invoice_id=$3 WHERE id=$1 AND restaurant_id=$2 AND invoice_id IS NULL",
          [visit.id, restaurant, invoice.id],
        );
      count++;
    }
  }
  return { id: `${month}:${count}`, invoices: count, visits: visits.length };
}
/** Rapproche un acompte avec sa facture émise une seule fois ; l’encaissement est enregistré dans Billing. */
export async function allocateHomeDeposit(
  db: DB,
  restaurant: string,
  user: Actor,
  paymentId: string,
) {
  const p = await one<{
    id: string;
    amount: number;
    invoice_id: string | null;
    paid_at: string;
    invoice_payment_id: string | null;
    method: "card" | "cash" | "bank";
  }>(db, "SELECT * FROM app.home_deposit_allocation_context($1,$2)", [
    restaurant,
    paymentId,
  ]);
  if (p.invoice_payment_id) return { id: p.invoice_payment_id };
  if (!p.invoice_id)
    throw new Error("Créez et émettez la facture avant le rapprochement.");
  const result = (await billingAction(
    db,
    restaurant,
    user,
    billingActionSchema.parse({
      action: "pay",
      id: p.invoice_id,
      amount: p.amount,
      paidOn: new Date(p.paid_at).toISOString().slice(0, 10),
      method: p.method,
    }),
  )) as { payment: string };
  await db.query("SELECT app.home_attach_invoice_payment($1,$2,$3)", [
    restaurant,
    paymentId,
    result.payment,
  ]);
  return { id: result.payment };
}
