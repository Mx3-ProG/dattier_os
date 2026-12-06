import { loyaltyForHome } from "@/features/commerce/public";
import { createHash } from "node:crypto";
import { rows, one } from "@/infrastructure/database/db";
import { z } from "zod";
import { homeActor } from "./access";
import type { HomeCatalog } from "./booking";
/** Un seul compte vérifié pour le CMS et le portail ; les lectures restent filtrées par RLS. */
export async function homePortal(restaurant: string) {
  return homeActor(restaurant, async (tx, user) => {
    const { catalog } = await one<{ catalog: HomeCatalog | null }>(
      tx,
      "SELECT app.home_catalog($1) AS catalog",
      [restaurant],
    );
    if (!catalog) throw new Error("Agence indisponible.");
    const workers = await rows<{ id: string }>(
      tx,
      "SELECT id FROM home_workers WHERE restaurant_id=$1 AND profile_id=$2 AND active",
      [restaurant, user.id],
    );
    return {
      catalog,
      loyalty: await loyaltyForHome(tx, restaurant),
      workerIds: workers.map((w) => w.id),
      beneficiaries: await rows(
        tx,
        "SELECT id,name,address,preferences FROM home_beneficiaries WHERE restaurant_id=$1 AND archived_at IS NULL ORDER BY name LIMIT 200",
        [restaurant],
      ),
      visits: await rows(
        tx,
        "SELECT id,beneficiary_id,worker_id,service_name,starts_at,ends_at,status,progress,declared_minutes,validated_minutes,included_minutes,billable_cents,invoice_id,price_cents,pricing_snapshot FROM home_visits WHERE restaurant_id=$1 ORDER BY starts_at DESC LIMIT 200",
        [restaurant],
      ),
      services: catalog.services,
      absences: await rows(
        tx,
        "SELECT id,worker_id,starts_at,ends_at,kind,note,status FROM home_absences WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 100",
        [restaurant],
      ),
      addresses: await rows(
        tx,
        "SELECT id,beneficiary_id,label,address FROM home_addresses WHERE restaurant_id=$1 ORDER BY created_at DESC",
        [restaurant],
      ),
      notifications: await rows(
        tx,
        "SELECT id,message,read_at,created_at FROM home_notifications WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 100",
        [restaurant],
      ),
      notificationPreferences:
        (
          await rows(
            tx,
            "SELECT locale,email_enabled,reminders_enabled FROM home_profile_preferences WHERE restaurant_id=$1 AND profile_id=$2",
            [restaurant, user.id],
          )
        )[0] ?? null,
      subscriptions: await rows(
        tx,
        "SELECT s.id,p.name,p.minutes_per_week,s.starts_on,s.ends_on,s.status FROM home_subscriptions s JOIN home_plans p ON p.id=s.plan_id AND p.restaurant_id=s.restaurant_id WHERE s.restaurant_id=$1 ORDER BY s.ends_on DESC",
        [restaurant],
      ),
      hours: await rows(
        tx,
        "SELECT subscription_id,visit_id,minutes,created_at FROM home_hour_ledger WHERE restaurant_id=$1 ORDER BY created_at DESC",
        [restaurant],
      ),
      support: (
        await one<{ cases: unknown[] }>(
          tx,
          "SELECT app.home_customer_support_state($1) AS cases",
          [restaurant],
        )
      ).cases,
      supportMessages: await rows(
        tx,
        "SELECT id,case_id,body,created_at,author_id<>$2 AS from_team FROM home_support_messages WHERE restaurant_id=$1 ORDER BY created_at",
        [restaurant, user.id],
      ),
      reports: await rows(
        tx,
        "SELECT id,visit_id,kind,body,created_at FROM home_reports WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 100",
        [restaurant],
      ),
      history: await rows(
        tx,
        "SELECT id,visit_id,status,progress,created_at FROM home_visit_history WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      payments: await rows(
        tx,
        "SELECT id,visit_id,amount,status FROM home_payments WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 100",
        [restaurant],
      ),
      reviews: await rows(
        tx,
        "SELECT visit_id,stars,body FROM home_reviews WHERE restaurant_id=$1",
        [restaurant],
      ),
    };
  });
}
const instant = z.iso.datetime({ offset: true }),
  id = z.string().uuid();
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("supportReply"),
    caseId: id,
    body: z.string().trim().min(1).max(2000),
  }),
  z.object({ action: z.literal("readNotifications") }),
  z.object({
    action: z.literal("notificationPreferences"),
    locale: z.enum(["fr", "en", "es", "de", "sv"]),
    emailEnabled: z.boolean(),
    remindersEnabled: z.boolean(),
  }),
  z.object({
    action: z.literal("acceptInvitation"),
    token: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.object({
    action: z.literal("duration"),
    visitId: id,
    minutes: z.number().int().min(0).max(1440),
  }),
  z.object({
    action: z.literal("address"),
    beneficiaryId: id,
    label: z.string().trim().min(1).max(100),
    address: z.string().trim().min(5).max(500),
  }),
  z.object({
    action: z.literal("useAddress"),
    beneficiaryId: id,
    addressId: id,
  }),
  z.object({
    action: z.literal("preferences"),
    beneficiaryId: id,
    preferences: z.string().max(2000),
    language: z.string().max(10),
  }),
  z.object({
    action: z.literal("support"),
    beneficiaryId: id,
    subject: z.string().trim().min(1).max(180),
    body: z.string().trim().min(1).max(5000),
  }),
  z.object({ action: z.literal("deletionRequest"), beneficiaryId: id }),
  z.object({
    action: z.literal("enroll"),
    name: z.string().trim().min(2).max(200),
    address: z.string().trim().min(5).max(500),
  }),
  z.object({
    action: z.literal("report"),
    visitId: id,
    report: z.string().trim().min(2).max(5000),
    declaredMinutes: z.number().int().min(0).max(1440),
  }),
  z.object({
    action: z.literal("workerStatus"),
    visitId: id,
    status: z.enum(["in_progress", "completed"]),
  }),
  z.object({
    action: z.literal("absence"),
    startsAt: instant,
    endsAt: instant,
    kind: z.enum(["leave", "training", "other"]),
    note: z.string().max(500),
  }),
  z.object({
    action: z.literal("progress"),
    visitId: id,
    progress: z.enum(["en_route", "arrived"]),
  }),
  z.object({
    action: z.literal("incident"),
    visitId: id,
    kind: z.enum(["report", "incident", "concern"]),
    body: z.string().trim().min(2).max(5000),
    visible: z.boolean(),
  }),
  z.object({ action: z.literal("cancel"), visitId: id }),
  z.object({ action: z.literal("reschedule"), visitId: id, startsAt: instant }),
  z.object({
    action: z.literal("review"),
    visitId: id,
    stars: z.number().int().min(1).max(5),
    body: z.string().max(2000),
  }),
]);
export async function portalAction(restaurant: string, raw: unknown) {
  const input = schema.parse(raw);
  return homeActor(restaurant, async (db) => {
    if (input.action === "supportReply")
      return one<{ id: string }>(
        db,
        "SELECT app.home_support_reply($1,$2,$3) AS id",
        [restaurant, input.caseId, input.body],
      );
    if (
      input.action === "readNotifications" ||
      input.action === "notificationPreferences"
    ) {
      await db.query("SELECT app.home_inbox_action($1,$2::jsonb)", [
        restaurant,
        JSON.stringify(input),
      ]);
      return { id: input.action };
    }
    if (input.action === "acceptInvitation")
      return one<{ id: string }>(
        db,
        "SELECT app.home_accept_invitation($1,$2) AS id",
        [restaurant, createHash("sha256").update(input.token).digest("hex")],
      );
    if (
      [
        "address",
        "useAddress",
        "preferences",
        "support",
        "deletionRequest",
      ].includes(input.action)
    )
      return (
        await one<{ result: { id: string } }>(
          db,
          "SELECT app.home_customer_context_action($1,$2::jsonb) AS result",
          [restaurant, JSON.stringify(input)],
        )
      ).result;
    if (input.action === "enroll")
      return one<{ id: string }>(db, "SELECT app.home_enroll($1,$2,$3) AS id", [
        restaurant,
        input.name,
        input.address,
      ]);
    if (input.action === "report")
      return one<{ id: string }>(
        db,
        "SELECT app.home_worker_report($1,$2,$3,$4) AS id",
        [restaurant, input.visitId, input.report, input.declaredMinutes],
      );
    if (input.action === "workerStatus")
      return one<{ id: string }>(
        db,
        "SELECT app.home_worker_status($1,$2,$3) AS id",
        [restaurant, input.visitId, input.status],
      );
    return (
      await one<{ result: { id: string } }>(
        db,
        "SELECT app.home_portal_action($1,$2::jsonb) AS result",
        [restaurant, JSON.stringify(input)],
      )
    ).result;
  });
}
