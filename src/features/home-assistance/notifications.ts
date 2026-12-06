import { createHash } from "node:crypto";
import { one, type DB } from "@/infrastructure/database/db";
import { messagingProviders, sendEmail } from "@/features/messaging/public";
type Run = <T>(fn: (db: DB) => Promise<T>) => Promise<T>;
export async function deliverHomeNotification(
  run: Run,
  restaurant: string,
  jobId: string,
  payload: Record<string, unknown>,
) {
  const { target } = await run((db) =>
    one<{
      target: {
        service: string;
        startsAt: string;
        status: string;
        timezone: string;
        emails: string[];
      } | null;
    }>(db, "SELECT app.home_notification_targets($1,$2) AS target", [
      restaurant,
      String(payload.visitId),
    ]),
  );
  if (!target) return;
  if (payload.status && payload.status !== target.status) return;
  if (
    payload.reminderAt &&
    (target.status !== "confirmed" ||
      Date.parse(String(payload.reminderAt)) !== Date.parse(target.startsAt))
  )
    return;
  const states: Record<string, string> = {
    requested: "Demande reçue",
    confirmed: "Intervention confirmée",
    in_progress: "Intervention commencée",
    completed: "Intervention terminée",
    cancelled: "Intervention annulée",
  };
  const subject = payload.reminderAt
    ? "Rappel de votre intervention"
    : (states[target.status] ?? "Suivi de votre intervention");
  const text = `${subject}\n${target.service}\n${new Date(target.startsAt).toLocaleString("fr-FR", { timeZone: target.timezone })}\nRetrouvez le détail dans votre espace Home Assistance.`;
  for (const email of target.emails) {
    const { enabled: recipientEnabled } = await run((db) =>
      one<{ enabled: boolean }>(
        db,
        "SELECT app.home_email_enabled($1,$2,$3) AS enabled",
        [restaurant, email, Boolean(payload.reminderAt)],
      ),
    );
    if (!recipientEnabled) continue;
    const id = createHash("sha256")
      .update(`${jobId}:${email.toLowerCase()}`)
      .digest("hex");
    const sent = await run((db) =>
      db.query("SELECT id FROM home_deliveries WHERE id=$1 AND status='sent'", [
        id,
      ]),
    );
    if (sent.rows.length) continue;
    const enabled = messagingProviders().email;
    let error: string | null = null;
    try {
      if (enabled)
        await sendEmail(email, subject, text, process.env.EMAIL_FROM!, {
          idempotencyKey: `home-${id}`,
        });
    } catch (e) {
      error = e instanceof Error ? e.message : "Échec de livraison";
    }
    await run((db) =>
      db.query(
        "INSERT INTO home_deliveries(id,restaurant_id,visit_id,recipient,status,error) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET status=excluded.status,error=excluded.error",
        [
          id,
          restaurant,
          String(payload.visitId),
          email,
          error ? "error" : enabled ? "sent" : "skipped",
          error,
        ],
      ),
    );
    if (error) throw new Error(error);
  }
}
