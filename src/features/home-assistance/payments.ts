import { z } from "zod";
import { homeActor } from "./access";
import { one, rows, type DB } from "@/infrastructure/database/db";
import {
  getPaymentProvider,
  stripeEnabled,
  paymentsSandbox,
  commissionBp,
} from "@/features/payments/public";
import { appOrigin } from "@/infrastructure/auth/oidc";
import { authenticated } from "@/features/platform/public";
import { requireHomeStaff } from "./operations";
import { enqueue } from "@/features/platform/public";
export async function homeCheckout(restaurant: string, raw: unknown) {
  const { visitId } = z.object({ visitId: z.string().uuid() }).parse(raw);
  if (!stripeEnabled() && !paymentsSandbox())
    throw new Error("Paiement en ligne non configuré.");
  const p = await homeActor(restaurant, (db) =>
    one<{
      payment: {
        id: string;
        amount: number;
        status: string;
        destination: string;
        label: string;
        checkout_url: string | null;
      };
    }>(db, "SELECT app.home_prepare_payment($1,$2) AS payment", [
      restaurant,
      visitId,
    ]),
  );
  if (p.payment.status !== "pending") throw new Error("Acompte déjà traité.");
  if (p.payment.checkout_url) return { url: p.payment.checkout_url };
  const metadata = { home_payment_id: p.payment.id, restaurant };
  const origin = appOrigin();
  const session = await getPaymentProvider().createCheckoutSession(
    {
      mode: "payment",
      success_url: `${origin}/home-assistance/${encodeURIComponent(restaurant)}?payment=return`,
      cancel_url: `${origin}/home-assistance/${encodeURIComponent(restaurant)}`,
      metadata,
      payment_intent_data: {
        metadata,
        transfer_data: { destination: p.payment.destination },
        application_fee_amount: Math.round(
          (p.payment.amount * commissionBp()) / 10000,
        ),
      },
      line_items: [
        {
          price_data: {
            currency: "eur",
            unit_amount: p.payment.amount,
            product_data: { name: `Acompte — ${p.payment.label}` },
          },
          quantity: 1,
        },
      ],
    },
    `home-deposit:${p.payment.id}`,
  );
  await homeActor(restaurant, async (db) => {
    await db.query("SELECT app.home_save_checkout($1,$2,$3,$4)", [
      restaurant,
      p.payment.id,
      session.id,
      session.url,
    ]);
  });
  return { url: session.url };
}
export type HomePaymentEvent = {
  id: string;
  type: string;
  paymentId?: string;
  session?: string;
  paymentIntent?: string;
  amount: number;
  currency: string;
  paid: boolean;
};
export async function queueHomePayment(
  db: DB,
  restaurant: string,
  event: HomePaymentEvent,
) {
  return enqueue(db, restaurant, "home_payment", event.id, event);
}
export async function settleHomePayment(
  db: DB,
  restaurant: string,
  event: HomePaymentEvent,
) {
  const p = (
    await rows<{
      id: string;
      visit_id: string;
      amount: number;
      status: string;
      payment_intent: string | null;
      stripe_session: string | null;
    }>(
      db,
      "SELECT id,visit_id,amount,status,payment_intent,stripe_session FROM home_payments WHERE restaurant_id=$1 AND (id=$2 OR payment_intent=$3) FOR UPDATE",
      [restaurant, event.paymentId ?? "", event.paymentIntent ?? ""],
    )
  )[0];
  if (!p) throw new Error("Acompte inconnu.");
  if (
    (
      await rows(db, "SELECT id FROM home_payment_events WHERE id=$1", [
        event.id,
      ])
    ).length
  )
    return;
  if (
    p.payment_intent &&
    event.paymentIntent &&
    p.payment_intent !== event.paymentIntent
  )
    throw new Error("Référence de paiement incohérente.");
  if (event.currency !== "eur" || event.amount !== p.amount)
    throw new Error("Montant ou devise du paiement incohérent.");
  if (event.session && p.stripe_session !== event.session)
    throw new Error("Session de paiement incohérente.");
  if (event.type === "charge.refunded") {
    await db.query("UPDATE home_payments SET status='refunded' WHERE id=$1", [
      p.id,
    ]);
  } else if (event.paid) {
    // L’annulation ne réserve jamais de nouveau le créneau. Le remboursement reste visible au responsable.
    const cancelled = (
      await one<{ cancelled: boolean }>(
        db,
        "SELECT status='cancelled' AS cancelled FROM home_visits WHERE id=$1 AND restaurant_id=$2",
        [p.visit_id, restaurant],
      )
    ).cancelled;
    await db.query(
      "UPDATE home_payments SET status=$2,payment_intent=coalesce(payment_intent,$3),paid_at=coalesce(paid_at,now()) WHERE id=$1 AND status IN ('pending','paid')",
      [
        p.id,
        cancelled ? "refund_pending" : "paid",
        event.paymentIntent ?? null,
      ],
    );
  }
  await db.query(
    "INSERT INTO home_payment_events(id,restaurant_id,payment_id) VALUES($1,$2,$3)",
    [event.id, restaurant, p.id],
  );
}

export async function homeRefund(restaurant: string, raw: unknown) {
  const { paymentId } = z.object({ paymentId: z.string().uuid() }).parse(raw);
  const payment = await authenticated(restaurant, async (db) => {
    await requireHomeStaff(db, restaurant, true);
    return one<{ id: string; payment_intent: string; status: string }>(
      db,
      "SELECT id,payment_intent,status FROM home_payments WHERE id=$1 AND restaurant_id=$2 AND status IN ('paid','refund_pending')",
      [paymentId, restaurant],
    );
  });
  if (!payment.payment_intent) throw new Error("Référence Stripe manquante.");
  await getPaymentProvider().refund(
    payment.payment_intent,
    `home-refund:${payment.id}`,
    { reverseTransfer: true, refundApplicationFee: true },
  );
  await authenticated(restaurant, async (db) => {
    await db.query("SELECT app.home_refund_requested($1,$2)", [
      restaurant,
      payment.id,
    ]);
  });
  return { id: payment.id, status: "refund_pending" };
}
