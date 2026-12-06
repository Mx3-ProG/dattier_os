import { allocateHomeDeposit } from "./invoicing";
import { z } from "zod";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { authenticated, enqueue } from "@/features/platform/public";
import { one, rows, type DB } from "@/infrastructure/database/db";
import { pricingRuleParamsSchema } from "./pricing";
const id = z.string().uuid(),
  short = z.string().trim().min(2).max(200);
export const homeOperationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("resolveSupport"),
      caseId: id,
      status: z.enum(["open", "in_progress", "resolved", "closed"]),
      resolution: z.string().max(5000),
    })
    .refine(
      (p) =>
        !["resolved", "closed"].includes(p.status) ||
        p.resolution.trim().length > 0,
      { message: "Précisez la résolution avant de clôturer." },
    ),
  z.object({
    action: z.literal("supportReply"),
    caseId: id,
    body: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal("plan"),
    name: short,
    priceCents: z.number().int().min(0).max(100000000),
    minutesPerWeek: z.number().int().min(0).max(10080),
    status: z.enum(["draft", "active", "archived"]),
    businessValidated: z.boolean(),
  }),
  z.object({
    action: z.literal("subscribe"),
    customerId: z.string().min(1),
    planId: id,
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    confirmed: z.literal(true),
  }),
  z.object({ action: z.literal("cancelSubscription"), id }),
  z.object({
    action: z.literal("inviteRelative"),
    beneficiaryId: id,
    email: z.email(),
  }),
  z.object({
    action: z.literal("recordOfflineDeposit"),
    visitId: id,
    method: z.enum(["cash", "bank"]),
    confirmed: z.literal(true),
  }),
  z.object({ action: z.literal("retryNotification"), visitId: id }),
  z.object({ action: z.literal("allocateDeposit"), paymentId: id }),
  z.object({
    action: z.literal("settings"),
    timezone: z.string().refine((v) => {
      try {
        new Intl.DateTimeFormat("fr", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Fuseau invalide"),
    noticeHours: z.number().int().min(0).max(720),
    cancellationHours: z.number().int().min(0).max(720),
    travelMinutes: z.number().int().min(0).max(240),
    depositBps: z.number().int().min(0).max(10000),
    capabilities: z.record(
      z.enum(["booking", "relatives", "reports", "billing"]),
      z.boolean(),
    ),
  }),
  z.object({
    action: z.literal("editBeneficiary"),
    id,
    name: short,
    address: z.string().trim().min(5).max(500),
    preferences: z.string().max(2000),
    serviceArea: z.string().max(200).default(""),
    language: z.string().max(10),
    preferredWorkerId: id.nullable(),
    archived: z.boolean(),
  }),
  z.object({
    action: z.literal("editWorker"),
    id,
    languages: z.array(z.string().max(10)).min(1).max(20),
    skills: z.array(short).max(30),
    serviceArea: z.string().max(200),
    maxWeeklyMinutes: z.number().int().min(60).max(10080),
    costHourlyCents: z.number().int().min(0).max(1000000),
    active: z.boolean(),
  }),
  z.object({
    action: z.literal("editService"),
    id,
    name: short,
    category: short,
    description: z.string().max(2000),
    hourlyCents: z.number().int().min(0).max(1000000),
    minimumMinutes: z.number().int().min(15).max(1440),
    travelCents: z.number().int().min(0).max(100000),
    roundingMinutes: z.number().int().min(1).max(60),
    taxBps: z.number().int().min(0).max(10000),
    pricesIncludeTax: z.boolean(),
    active: z.boolean(),
  }),
  z.object({
    action: z.literal("weekly"),
    workerId: id,
    weekday: z.number().int().min(0).max(6),
    startsLocal: z.string().regex(/^\d{2}:\d{2}$/),
    endsLocal: z.string().regex(/^\d{2}:\d{2}$/),
  }),
  z.object({ action: z.literal("removeWeekly"), id }),
  z.object({
    action: z.literal("decideAbsence"),
    id,
    status: z.enum(["approved", "rejected"]),
  }),
  z.object({
    action: z.literal("pricingRule"),
    name: short,
    kind: z.enum(["surcharge", "discount", "promo_code"]),
    priority: z.number().int().min(0).max(1000),
    params: pricingRuleParamsSchema,
    code: z.string().max(80).optional(),
  }),
  z.object({ action: z.literal("disableRule"), id }),
  z.object({ action: z.literal("cancelSeries"), recurrenceId: id }),
  z.object({
    action: z.literal("grantEmail"),
    beneficiaryId: id,
    email: z.email(),
  }),
]);
export async function requireHomeStaff(
  db: DB,
  restaurant: string,
  finance = false,
) {
  const { allowed } = await one<{ allowed: boolean }>(
    db,
    "SELECT app.home_staff($1,$2::text[]) AS allowed",
    [
      restaurant,
      finance ? ["OWNER", "MANAGER", "ACCOUNTANT"] : ["OWNER", "MANAGER"],
    ],
  );
  if (!allowed) throw new Error("Accès responsable requis.");
}
export async function homeOperations(restaurant: string, raw: unknown) {
  const p = homeOperationSchema.parse(raw);
  return authenticated(restaurant, async (db, user) => {
    await requireHomeStaff(
      db,
      restaurant,
      ["recordOfflineDeposit", "allocateDeposit"].includes(p.action),
    );
    let result: { id: string } | undefined;
    switch (p.action) {
      case "resolveSupport":
        result = await one(
          db,
          "SELECT app.home_support_resolve($1,$2,$3,$4) AS id",
          [restaurant, p.caseId, p.status, p.resolution],
        );
        break;
      case "supportReply":
        result = await one(
          db,
          "SELECT app.home_support_reply($1,$2,$3) AS id",
          [restaurant, p.caseId, p.body],
        );
        break;
      case "plan":
        if (p.status === "active" && !p.businessValidated)
          throw new Error(
            "Validez les conditions du forfait avant de l’activer.",
          );
        result = await one(
          db,
          "INSERT INTO home_plans(restaurant_id,name,price_cents,minutes_per_week,status) VALUES($1,$2,$3,$4,$5) RETURNING id",
          [restaurant, p.name, p.priceCents, p.minutesPerWeek, p.status],
        );
        break;
      case "subscribe": {
        await one(
          db,
          "SELECT id FROM home_plans WHERE id=$1 AND restaurant_id=$2 AND status='active'",
          [p.planId, restaurant],
        );
        await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `${restaurant}:subscription:${p.customerId}`,
        ]);
        if (
          (
            await rows(
              db,
              "SELECT id FROM home_subscriptions WHERE restaurant_id=$1 AND customer_id=$2 AND status='active' AND starts_on<=$4::date AND ends_on>=$3::date",
              [restaurant, p.customerId, p.startsOn, p.endsOn],
            )
          ).length
        )
          throw new Error("Un forfait actif couvre déjà cette période.");
        result = await one(
          db,
          "INSERT INTO home_subscriptions(restaurant_id,customer_id,plan_id,starts_on,ends_on) VALUES($1,$2,$3,$4,$5) RETURNING id",
          [restaurant, p.customerId, p.planId, p.startsOn, p.endsOn],
        );
        break;
      }
      case "cancelSubscription":
        result = await one(
          db,
          "UPDATE home_subscriptions SET status='cancelled' WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [p.id, restaurant],
        );
        break;
      case "inviteRelative": {
        await one(
          db,
          "SELECT id FROM home_beneficiaries WHERE id=$1 AND restaurant_id=$2 AND archived_at IS NULL",
          [p.beneficiaryId, restaurant],
        );
        const token = randomBytes(32).toString("hex");
        const invitation = await one<{ id: string }>(
          db,
          "INSERT INTO home_relative_invitations(restaurant_id,beneficiary_id,email,token_hash,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id",
          [
            restaurant,
            p.beneficiaryId,
            p.email.toLowerCase(),
            createHash("sha256").update(token).digest("hex"),
            user.id,
          ],
        );
        return {
          ...invitation,
          url: `/home-assistance/${encodeURIComponent(restaurant)}/invitation/${token}`,
        };
      }
      case "recordOfflineDeposit": {
        const v = await one<{ amount: number }>(
          db,
          "SELECT (pricing_snapshot->'price'->>'depositCents')::integer AS amount FROM home_visits WHERE id=$1 AND restaurant_id=$2 AND status IN ('requested','confirmed') FOR UPDATE",
          [p.visitId, restaurant],
        );
        if (!v.amount || v.amount < 1)
          throw new Error("Aucun acompte attendu pour cette visite.");
        const payment = await one<{ id: string; status: string }>(
          db,
          "SELECT app.home_offline_deposit($1,$2,$3) AS id,'paid'::text AS status",
          [restaurant, p.visitId, p.method],
        );
        result = { id: payment.id };
        break;
      }
      case "retryNotification":
        await one(
          db,
          "SELECT id FROM home_visits WHERE id=$1 AND restaurant_id=$2",
          [p.visitId, restaurant],
        );
        result = {
          id: await enqueue(
            db,
            restaurant,
            "home_notify",
            `manual:${randomUUID()}`,
            { visitId: p.visitId },
          ),
        };
        break;
      case "allocateDeposit":
        result = await allocateHomeDeposit(db, restaurant, user, p.paymentId);
        break;
      case "settings":
        result = await one(
          db,
          "INSERT INTO home_settings(restaurant_id,timezone,notice_hours,cancellation_hours,travel_minutes,deposit_bps,capabilities) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(restaurant_id) DO UPDATE SET timezone=excluded.timezone,notice_hours=excluded.notice_hours,cancellation_hours=excluded.cancellation_hours,travel_minutes=excluded.travel_minutes,deposit_bps=excluded.deposit_bps,capabilities=excluded.capabilities RETURNING restaurant_id AS id",
          [
            restaurant,
            p.timezone,
            p.noticeHours,
            p.cancellationHours,
            p.travelMinutes,
            p.depositBps,
            JSON.stringify(p.capabilities),
          ],
        );
        break;
      case "editBeneficiary":
        result = await one(
          db,
          "UPDATE home_beneficiaries SET name=$3,address=$4,preferences=$5,language=$6,preferred_worker_id=$7,archived_at=CASE WHEN $8 THEN now() ELSE NULL END,service_area=$9 WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [
            p.id,
            restaurant,
            p.name,
            p.address,
            p.preferences,
            p.language,
            p.preferredWorkerId,
            p.archived,
            p.serviceArea,
          ],
        );
        break;
      case "editWorker":
        result = await one(
          db,
          "UPDATE home_workers SET languages=$3,skills=$4,service_area=$5,max_weekly_minutes=$6,cost_hourly_cents=$7,active=$8 WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [
            p.id,
            restaurant,
            p.languages,
            p.skills,
            p.serviceArea,
            p.maxWeeklyMinutes,
            p.costHourlyCents,
            p.active,
          ],
        );
        break;
      case "editService":
        result = await one(
          db,
          "UPDATE home_services SET name=$3,category=$4,description=$5,hourly_cents=$6,minimum_minutes=$7,travel_cents=$8,rounding_minutes=$9,tax_bps=$10,prices_include_tax=$11,active=$12 WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [
            p.id,
            restaurant,
            p.name,
            p.category,
            p.description,
            p.hourlyCents,
            p.minimumMinutes,
            p.travelCents,
            p.roundingMinutes,
            p.taxBps,
            p.pricesIncludeTax,
            p.active,
          ],
        );
        break;
      case "weekly":
        result = await one(
          db,
          "INSERT INTO home_weekly_availability(restaurant_id,worker_id,weekday,starts_local,ends_local) VALUES($1,$2,$3,$4::time,$5::time) RETURNING id",
          [restaurant, p.workerId, p.weekday, p.startsLocal, p.endsLocal],
        );
        break;
      case "removeWeekly":
        result = await one(
          db,
          "DELETE FROM home_weekly_availability WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [p.id, restaurant],
        );
        break;
      case "decideAbsence": {
        const a = await one<{
          id: string;
          worker_id: string;
          starts_at: string;
          ends_at: string;
        }>(
          db,
          "SELECT id,worker_id,starts_at,ends_at FROM home_absences WHERE id=$1 AND restaurant_id=$2 AND status='requested' FOR UPDATE",
          [p.id, restaurant],
        );
        if (p.status === "approved") {
          await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            `${restaurant}:${a.worker_id}`,
          ]);
          const conflicts = await rows(
            db,
            "SELECT id FROM home_visits WHERE restaurant_id=$1 AND worker_id=$2 AND status IN ('confirmed','in_progress') AND starts_at<$4::timestamptz AND $3::timestamptz<ends_at LIMIT 1",
            [restaurant, a.worker_id, a.starts_at, a.ends_at],
          );
          if (conflicts.length)
            throw new Error(
              "Réaffectez les interventions en conflit avant d’approuver cette absence.",
            );
        }
        result = await one(
          db,
          "UPDATE home_absences SET status=$3,decided_by=$4 WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [p.id, restaurant, p.status, user.id],
        );
        break;
      }
      case "pricingRule":
        result = await one(
          db,
          "INSERT INTO home_pricing_rules(restaurant_id,name,kind,priority,params,code) VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING id",
          [
            restaurant,
            p.name,
            p.kind,
            p.priority,
            JSON.stringify(p.params),
            p.code?.toUpperCase() ?? null,
          ],
        );
        break;
      case "disableRule":
        result = await one(
          db,
          "UPDATE home_pricing_rules SET active=false WHERE id=$1 AND restaurant_id=$2 RETURNING id",
          [p.id, restaurant],
        );
        break;
      case "cancelSeries": {
        const changed = await rows<{ id: string }>(
          db,
          "UPDATE home_visits SET status='cancelled' WHERE restaurant_id=$1 AND recurrence_id=$2 AND status IN ('requested','confirmed') AND starts_at>now() RETURNING id",
          [restaurant, p.recurrenceId],
        );
        if (!changed.length)
          throw new Error("Aucune intervention future dans cette série.");
        result = { id: p.recurrenceId };
        break;
      }
      case "grantEmail": {
        const profile = await one<{ id: string }>(
          db,
          "SELECT id FROM profiles WHERE lower(email)=lower($1) AND status='active'",
          [p.email],
        );
        result = await one(
          db,
          "INSERT INTO home_relative_grants(restaurant_id,beneficiary_id,profile_id,granted_by) VALUES($1,$2,$3,$4) RETURNING id",
          [restaurant, p.beneficiaryId, profile.id, user.id],
        );
        break;
      }
    }
    if (!result) throw new Error("Opération impossible.");
    await db.query(
      "INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES($1,$2,$3,$4,$5)",
      [randomUUID(), restaurant, user.id, `home.${p.action}`, result.id],
    );
    return result;
  });
}
export async function homeOperationsState(restaurant: string) {
  return authenticated(restaurant, async (db) => {
    await requireHomeStaff(db, restaurant, true);
    return {
      payments: await rows(
        db,
        "SELECT id,visit_id,amount,status,invoice_payment_id FROM home_payments WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      deliveries: await rows(
        db,
        "SELECT id,visit_id,recipient,status,error,created_at FROM home_deliveries WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      support: (
        await one<{ cases: unknown[] }>(
          db,
          "SELECT app.home_support_state($1) AS cases",
          [restaurant],
        )
      ).cases,
      paymentVisits: await rows(
        db,
        "SELECT id,service_name,starts_at FROM home_visits WHERE restaurant_id=$1 AND status IN ('requested','confirmed') AND coalesce((pricing_snapshot->'price'->>'depositCents')::integer,0)>0 ORDER BY starts_at LIMIT 200",
        [restaurant],
      ),
      customers: await rows(
        db,
        "SELECT id,name FROM customers WHERE restaurant_id=$1 ORDER BY name",
        [restaurant],
      ),
      plans: await rows(
        db,
        "SELECT * FROM home_plans WHERE restaurant_id=$1 ORDER BY name",
        [restaurant],
      ),
      subscriptions: await rows(
        db,
        "SELECT * FROM home_subscriptions WHERE restaurant_id=$1 ORDER BY starts_on DESC",
        [restaurant],
      ),
      hours: await rows(
        db,
        "SELECT * FROM home_hour_ledger WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      supportMessages: await rows(
        db,
        "SELECT id,case_id,body,created_at FROM home_support_messages WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      settings:
        (
          await rows(db, "SELECT * FROM home_settings WHERE restaurant_id=$1", [
            restaurant,
          ])
        )[0] ?? null,
      beneficiaries: await rows(
        db,
        "SELECT id,name,address,preferences,language,service_area,preferred_worker_id,archived_at FROM home_beneficiaries WHERE restaurant_id=$1 ORDER BY name",
        [restaurant],
      ),
      workers: await rows(
        db,
        "SELECT w.*,p.name FROM home_workers w JOIN profiles p ON p.id=w.profile_id WHERE w.restaurant_id=$1 ORDER BY p.name",
        [restaurant],
      ),
      services: await rows(
        db,
        "SELECT * FROM home_services WHERE restaurant_id=$1 ORDER BY name",
        [restaurant],
      ),
      weekly: await rows(
        db,
        "SELECT * FROM home_weekly_availability WHERE restaurant_id=$1 ORDER BY weekday,starts_local",
        [restaurant],
      ),
      absences: await rows(
        db,
        "SELECT * FROM home_absences WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      rules: await rows(
        db,
        "SELECT * FROM home_pricing_rules WHERE restaurant_id=$1 AND active ORDER BY priority",
        [restaurant],
      ),
      reports: await rows(
        db,
        "SELECT * FROM home_reports WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      history: await rows(
        db,
        "SELECT * FROM home_visit_history WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      reviews: await rows(
        db,
        "SELECT * FROM home_reviews WHERE restaurant_id=$1 ORDER BY created_at DESC LIMIT 200",
        [restaurant],
      ),
      kpis: await one(
        db,
        "SELECT count(*)::int AS total,count(*) FILTER(WHERE status='requested')::int AS requested,count(*) FILTER(WHERE status='confirmed')::int AS confirmed,count(*) FILTER(WHERE status='completed' AND validated_minutes IS NULL)::int AS awaiting_validation,coalesce(sum(billable_cents) FILTER(WHERE status='completed'),0)::bigint AS billed FROM home_visits WHERE restaurant_id=$1",
        [restaurant],
      ),
      profitability: await rows(
        db,
        "SELECT v.service_name,count(*)::int AS visits,coalesce(sum(v.billable_cents),0)::bigint AS revenue,coalesce(sum(round(w.cost_hourly_cents*coalesce(v.validated_minutes,0)::numeric/60)),0)::bigint AS estimated_cost FROM home_visits v LEFT JOIN home_workers w ON w.id=v.worker_id AND w.restaurant_id=v.restaurant_id WHERE v.restaurant_id=$1 AND v.status='completed' GROUP BY v.service_name ORDER BY revenue DESC",
        [restaurant],
      ),
    };
  });
}
