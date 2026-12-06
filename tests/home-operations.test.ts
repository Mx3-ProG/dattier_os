import { claimReward } from "../src/features/commerce/rewards";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "../src/infrastructure/database/migrate";
import {
  calculateBookingPrice,
  repriceForActualMinutes,
  type PricingInput,
} from "../src/features/home-assistance/pricing";
import { ensureDefaults } from "../src/features/finance/service";
import {
  billingAction,
  billingActionSchema,
} from "../src/features/billing/service";
import {
  draftMonthlyInvoices,
  allocateHomeDeposit,
} from "../src/features/home-assistance/invoicing";
import {
  getPaymentProvider,
  setPaymentClient,
} from "../src/features/payments/provider";
import { settleHomePayment } from "../src/features/home-assistance/payments";
import {
  calendarEvent,
  csvCell,
} from "../src/features/home-assistance/documents";
import { priceSnapshot } from "../src/features/home-assistance/booking";
import { zonedToUtc } from "../src/features/home-assistance/time";
const base: PricingInput = {
  serviceCode: "service",
  startsAt: new Date("2027-01-04T10:00:00Z"),
  durationMinutes: 61,
  timeZone: "Europe/Madrid",
  hourlyRateCents: 2000,
  taxRateBps: 2000,
  pricesIncludeTax: true,
  roundingMinutes: 15,
  minDurationMinutes: 60,
  travelFeeCents: 300,
  depositRateBps: 1000,
};
test("prix détaillé, promotion, TVA, acompte et durée réelle utilisent le même historique", () => {
  const rules = [
    {
      id: "promo",
      name: "Bienvenue",
      kind: "promo_code" as const,
      priority: 0,
      code: "BONJOUR",
      params: { type: "percent_off" as const, percent_bps: 1000 },
    },
  ];
  const result = calculateBookingPrice(
    { ...base, promoCode: "bonjour" },
    rules,
  );
  assert.equal(result.billedMinutes, 75);
  assert.equal(result.totalCents, 2550);
  assert.equal(result.depositCents, 255);
  assert.equal(result.netCents + result.taxCents, result.totalCents);
  assert.equal(
    repriceForActualMinutes({ input: base, rules: [] }, 90).totalCents,
    3300,
  );
  assert.equal(
    calculateBookingPrice({ ...base, promoCode: "introuvable" }, rules)
      .promoCodeRejected,
    true,
  );
});
test("documents calendrier et export neutralisent les caractères de contrôle", () => {
  assert.equal(csvCell('=HYPERLINK("bad")'), '"\'=HYPERLINK(""bad"")"');
  const ics = calendarEvent({
    id: "visit",
    service_name: "Repas, domicile\nAttention",
    starts_at: "2027-01-04T10:00:00Z",
    ends_at: "2027-01-04T11:00:00Z",
    status: "requested",
  });
  assert.match(ics, /SUMMARY:Repas\\, domicile\\nAttention/);
  assert.match(ics, /STATUS:TENTATIVE/);
  assert.equal(
    zonedToUtc("2027-03-29", "10:00", "Europe/Madrid").toISOString(),
    "2027-03-29T08:00:00.000Z",
  );
});
test("le remboursement d’un acompte restitue aussi le transfert et la commission", async () => {
  const calls: unknown[] = [];
  setPaymentClient({
    refunds: {
      create: async (params: unknown, options: unknown) => {
        calls.push({ params, options });
      },
    },
  });
  try {
    await getPaymentProvider().refund("pi_test", "refund-test", {
      reverseTransfer: true,
      refundApplicationFee: true,
    });
    assert.deepEqual(calls[0], {
      params: {
        payment_intent: "pi_test",
        reverse_transfer: true,
        refund_application_fee: true,
      },
      options: { idempotencyKey: "refund-test" },
    });
    await getPaymentProvider().refund("pi_legacy", "legacy-test");
    assert.deepEqual(calls[1], {
      params: { payment_intent: "pi_legacy" },
      options: { idempotencyKey: "legacy-test" },
    });
  } finally {
    setPaymentClient(undefined);
  }
});
test("parcours métier : inscription, planning hebdomadaire, réservations, absences, incidents et acompte idempotent", async () => {
  const db = new PGlite();
  const worker = randomUUID(),
    service = randomUUID();
  try {
    await db.exec(await readFile("database/migrations/001_core.sql", "utf8"));
    await migrate(db);
    await db.query(
      "INSERT INTO organizations(id,name) VALUES('home-org','Agence'),('alien-org','Autre')",
    );
    await db.query("UPDATE app.organization_plans SET plan=39");
    await db.query(
      "INSERT INTO restaurants(id,name,organization_id,industry) VALUES('home','Agence','home-org','home_assistance'),('alien','Autre','alien-org','home_assistance')",
    );
    await db.query(
      "INSERT INTO profiles(id,name,role,email) VALUES('owner','Gestion','OWNER','owner@example.test'),('worker','Intervenant','WAITER','worker@example.test'),('customer','Client','WAITER','customer@example.test'),('stranger','Autre','WAITER','stranger@example.test')",
    );
    await db.query(
      "INSERT INTO memberships(profile_id,restaurant_id,role) VALUES('owner','home','OWNER'),('worker','home','WAITER')",
    );
    await db.query(
      "INSERT INTO home_workers(id,restaurant_id,profile_id,skills) VALUES($1,'home','worker',ARRAY['repas'])",
      [worker],
    );
    await db.query(
      "INSERT INTO home_services(id,restaurant_id,name,hourly_cents,required_skills) VALUES($1,'home','Repas',2000,ARRAY['repas'])",
      [service],
    );
    await db.query(
      "INSERT INTO home_weekly_availability(restaurant_id,worker_id,weekday,starts_local,ends_local) VALUES('home',$1,0,'08:00','18:00')",
      [worker],
    );
    const run = <T>(
      user: string,
      fn: (tx: import("../src/infrastructure/database/db").DB) => Promise<T>,
      restaurant = "home",
      publicMode = false,
    ) =>
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE atacuisine_app");
        await tx.query(
          "SELECT set_config('app.user_id',$1,true),set_config('app.restaurant_id',$2,true),set_config('app.public',$3,true)",
          [user, restaurant, String(publicMode)],
        );
        return fn(tx);
      });
    const bid = (
      await run("customer", (tx) =>
        tx.query<{ id: string }>(
          "SELECT app.home_enroll('home','Madame Exemple','1 rue Exemple, Bernay') AS id",
        ),
      )
    ).rows[0].id;
    assert.ok(bid);
    await db.query(
      "INSERT INTO addon_legacy_grants(restaurant_id,addon_id) VALUES('home','loyalty'),('home','client-invoices')",
    );
    await db.query(
      "UPDATE customers SET consent=true WHERE restaurant_id='home'",
    );
    const token = "invitation-token";
    await run("owner", (tx) =>
      tx.query(
        "INSERT INTO home_relative_invitations(restaurant_id,beneficiary_id,email,token_hash,created_by) VALUES('home',$1,'stranger@example.test',$2,'owner')",
        [bid, createHash("sha256").update(token).digest("hex")],
      ),
    );
    await assert.rejects(
      run("customer", (tx) =>
        tx.query("SELECT app.home_accept_invitation('home',$1)", [
          createHash("sha256").update(token).digest("hex"),
        ]),
      ),
      /adresse/,
    );
    await run("stranger", (tx) =>
      tx.query("SELECT app.home_accept_invitation('home',$1)", [
        createHash("sha256").update(token).digest("hex"),
      ]),
    );
    assert.equal(
      (
        await run("stranger", (tx) =>
          tx.query("SELECT id FROM home_beneficiaries"),
        )
      ).rows.length,
      1,
    );
    await db.query(
      "UPDATE home_relative_grants SET revoked_at=now() WHERE profile_id='stranger'",
    );
    assert.equal(
      (
        await run("stranger", (tx) =>
          tx.query("SELECT id FROM home_beneficiaries"),
        )
      ).rows.length,
      0,
    );

    await assert.rejects(
      run(
        "customer",
        (tx) =>
          tx.query(
            "SELECT app.home_enroll('home','Madame Exemple','1 rue Exemple, Bernay')",
          ),
        "home",
        true,
      ),
    );
    const slots = await run("customer", (tx) =>
      tx.query<{ c: unknown[] }>(
        "SELECT app.home_candidates('home',$1,$2,'2027-01-04T10:00:00Z','2027-01-04T11:00:00Z') AS c",
        [bid, service],
      ),
    );
    assert.equal(slots.rows[0].c.length, 1);
    await assert.rejects(
      run("stranger", (tx) =>
        tx.query(
          "SELECT app.home_candidates('home',$1,$2,'2027-01-04T10:00:00Z','2027-01-04T11:00:00Z')",
          [bid, service],
        ),
      ),
    );
    const key = randomUUID();
    const payload = {
      beneficiaryId: bid,
      serviceId: service,
      workerId: worker,
      startsAt: "2027-01-04T10:00:00Z",
      endsAt: "2027-01-04T11:00:00Z",
      requestKey: key,
      snapshot: {
        input: { ...base, durationMinutes: 60 },
        rules: [],
        price: { totalCents: 2000, depositCents: 200 },
      },
    };
    const book = () =>
      run("customer", (tx) =>
        tx.query<{ id: string }>(
          "SELECT app.home_book('home',$1::jsonb) AS id",
          [JSON.stringify(payload)],
        ),
      );
    const visit = (await book()).rows[0].id;
    assert.equal((await book()).rows[0].id, visit);
    await assert.rejects(
      run("customer", (tx) =>
        tx.query("SELECT app.home_book('home',$1::jsonb)", [
          JSON.stringify({ ...payload, requestKey: randomUUID() }),
        ]),
      ),
      /pris|indisponible/,
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM home_visit_history WHERE visit_id=$1",
          [visit],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      db.query("UPDATE home_visits SET status='confirmed' WHERE id=$1", [
        visit,
      ]),
      /Acompte/,
    );
    const payment = randomUUID();
    await db.query(
      "INSERT INTO home_payments(id,restaurant_id,visit_id,amount,stripe_session) VALUES($1,'home',$2,200,'cs_home')",
      [payment, visit],
    );
    const event = {
      id: "evt_home",
      type: "checkout.session.completed",
      paymentId: payment,
      session: "cs_home",
      paymentIntent: "pi_home",
      amount: 200,
      currency: "eur",
      paid: true,
    };
    const workerRun = (
      fn: (
        tx: import("../src/infrastructure/database/db").DB,
      ) => Promise<unknown>,
    ) =>
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE atacuisine_worker");
        await tx.query(
          "SELECT set_config('app.restaurant_id','home',true),set_config('app.public','true',true)",
        );
        return fn(tx);
      });
    await workerRun((tx) => settleHomePayment(tx, "home", event));
    await workerRun((tx) => settleHomePayment(tx, "home", event));
    assert.equal(
      (
        await db.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM home_payment_events",
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "SELECT points AS n FROM customers WHERE restaurant_id='home'",
        )
      ).rows[0].n,
      2,
    );
    await db.query("UPDATE home_visits SET status='confirmed' WHERE id=$1", [
      visit,
    ]);
    const absence = (
      await run("worker", (tx) =>
        tx.query<{ r: { id: string } }>(
          "SELECT app.home_portal_action('home',$1::jsonb) AS r",
          [
            JSON.stringify({
              action: "absence",
              startsAt: "2027-01-11T09:00:00Z",
              endsAt: "2027-01-11T12:00:00Z",
              kind: "leave",
              note: "Congé",
            }),
          ],
        ),
      )
    ).rows[0].r.id;
    await db.query("UPDATE home_absences SET status='approved' WHERE id=$1", [
      absence,
    ]);
    const blocked = await run("customer", (tx) =>
      tx.query<{ c: unknown[] }>(
        "SELECT app.home_candidates('home',$1,$2,'2027-01-11T10:00:00Z','2027-01-11T11:00:00Z') AS c",
        [bid, service],
      ),
    );
    assert.equal(blocked.rows[0].c.length, 0);
    await run("worker", (tx) =>
      tx.query("SELECT app.home_portal_action('home',$1::jsonb)", [
        JSON.stringify({
          action: "incident",
          visitId: visit,
          kind: "incident",
          body: "Incident privé",
          visible: true,
        }),
      ]),
    );
    assert.equal(
      (await run("customer", (tx) => tx.query("SELECT id FROM home_reports")))
        .rows.length,
      0,
    );
    assert.equal(
      (await run("stranger", (tx) => tx.query("SELECT id FROM home_payments")))
        .rows.length,
      0,
    );
    await assert.rejects(
      run("customer", (tx) =>
        tx.query("SELECT app.home_portal_action('home',$1::jsonb)", [
          JSON.stringify({
            action: "review",
            visitId: visit,
            stars: 5,
            body: "Avis trop tôt",
          }),
        ]),
      ),
      /terminée/,
    );
    await run("customer", (tx) =>
      tx.query("SELECT app.home_portal_action('home',$1::jsonb)", [
        JSON.stringify({ action: "cancel", visitId: visit }),
      ]),
    );
    assert.equal(
      (
        await db.query<{ status: string }>(
          "SELECT status FROM home_payments WHERE id=$1",
          [payment],
        )
      ).rows[0].status,
      "refund_pending",
    );
    assert.ok(
      (await db.query("SELECT id FROM outbox_jobs WHERE kind='home_notify'"))
        .rows.length >= 2,
    );

    await workerRun((tx) =>
      settleHomePayment(tx, "home", {
        ...event,
        id: "evt_refund_home",
        type: "charge.refunded",
        session: undefined,
      }),
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "SELECT points AS n FROM customers WHERE restaurant_id='home'",
        )
      ).rows[0].n,
      0,
    );
    await ensureDefaults(db, "home");
    await db.query(
      "UPDATE fin_settings SET vat_regime='franchise' WHERE restaurant_id='home'",
    );
    for (const at of ["2027-01-18T10:00:00Z", "2027-01-25T10:00:00Z"])
      await db.query(
        "INSERT INTO home_visits(id,restaurant_id,beneficiary_id,service_name,starts_at,ends_at,price_cents,status,declared_minutes,validated_minutes,billable_cents) VALUES($1,'home',$2,'Repas',$3::timestamptz,$3::timestamptz+interval '1 hour',2000,'completed',60,60,2000)",
        [randomUUID(), bid, at],
      );
    const owner = { id: "owner", name: "Gestion", role: "OWNER" as const };
    const consolidated = await run("owner", (tx) =>
      draftMonthlyInvoices(tx, "home", owner, "2027-01", null),
    );
    assert.equal(consolidated.invoices, 1);
    assert.equal(consolidated.visits, 2);
    assert.equal(
      (
        await run("owner", (tx) =>
          draftMonthlyInvoices(tx, "home", owner, "2027-01", null),
        )
      ).invoices,
      0,
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "SELECT count(DISTINCT invoice_id)::int AS n FROM home_visits WHERE restaurant_id='home' AND status='completed'",
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query<{ gross: number }>(
          "SELECT gross FROM fin_invoices WHERE restaurant_id='home'",
        )
      ).rows[0].gross,
      4000,
    );

    const invoice = (
      await db.query<{ id: string }>(
        "SELECT id FROM fin_invoices WHERE restaurant_id='home'",
      )
    ).rows[0].id;
    await db.query(
      "INSERT INTO fin_company(restaurant_id,legal_name,address,siren,late_penalty) VALUES('home','Agence','1 rue Exemple, Bernay','123456789','Conditions de règlement de test')",
    );
    await run("owner", (tx) =>
      billingAction(
        tx,
        "home",
        owner,
        billingActionSchema.parse({ action: "issue", id: invoice }),
      ),
    );
    const completed = (
      await db.query<{ id: string }>(
        "SELECT id FROM home_visits WHERE restaurant_id='home' AND status='completed' LIMIT 1",
      )
    ).rows[0].id;
    const deposit = randomUUID();
    await db.query(
      "INSERT INTO home_payments(id,restaurant_id,visit_id,amount) VALUES($1,'home',$2,200)",
      [deposit, completed],
    );
    await db.query(
      "UPDATE home_payments SET status='paid',paid_at=now() WHERE id=$1",
      [deposit],
    );
    const allocated = await run("owner", (tx) =>
      allocateHomeDeposit(tx, "home", owner, deposit),
    );
    assert.equal(
      (
        await run("owner", (tx) =>
          allocateHomeDeposit(tx, "home", owner, deposit),
        )
      ).id,
      allocated.id,
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM fin_invoice_payments WHERE invoice_id=$1",
          [invoice],
        )
      ).rows[0].n,
      1,
    );
    const doc = (
      await run("customer", (tx) =>
        tx.query<{ doc: { gross: number } }>(
          "SELECT app.home_invoice_document('home',$1) AS doc",
          [completed],
        ),
      )
    ).rows[0].doc;
    assert.equal(doc.gross, 4000);

    // Boîte de réception, préférences relues à l'envoi et isolation des forfaits.
    assert.ok(
      (
        await run("customer", (tx) =>
          tx.query("SELECT id FROM home_notifications"),
        )
      ).rows.length > 0,
    );
    await run("customer", (tx) =>
      tx.query("SELECT app.home_inbox_action('home',$1::jsonb)", [
        JSON.stringify({
          action: "notificationPreferences",
          locale: "es",
          emailEnabled: false,
          remindersEnabled: false,
        }),
      ]),
    );
    const permitted = (await workerRun((tx) =>
      tx.query<{ enabled: boolean }>(
        "SELECT app.home_email_enabled('home','customer@example.test',true) AS enabled",
      ),
    )) as { rows: { enabled: boolean }[] };
    assert.equal(permitted.rows[0].enabled, false);
    await run("customer", (tx) =>
      tx.query(
        "SELECT app.home_inbox_action('home','{\"action\":\"readNotifications\"}'::jsonb)",
      ),
    );
    assert.equal(
      (
        await run("customer", (tx) =>
          tx.query("SELECT id FROM home_notifications WHERE read_at IS NULL"),
        )
      ).rows.length,
      0,
    );
    await db.query(
      "INSERT INTO home_settings(restaurant_id,deposit_bps) VALUES('home',2000)",
    );
    const quote = {
      beneficiaryId: bid,
      serviceId: service,
      startsAt: "2027-02-01T10:00:00Z",
      durationMinutes: 60,
    };
    assert.equal(
      (await run("customer", (tx) => priceSnapshot(tx, "home", quote))).price
        .depositCents,
      400,
    );
    const customer = (
      await db.query<{ id: string }>(
        "SELECT id FROM customers WHERE restaurant_id='home'",
      )
    ).rows[0].id;
    const plan = (
      await run("owner", (tx) =>
        tx.query<{ id: string }>(
          "INSERT INTO home_plans(restaurant_id,name,price_cents,minutes_per_week,status) VALUES('home','Forfait déclaré',5000,90,'active') RETURNING id",
        ),
      )
    ).rows[0].id;
    await assert.rejects(
      run("customer", (tx) =>
        tx.query(
          "INSERT INTO home_subscriptions(restaurant_id,customer_id,plan_id,starts_on,ends_on) VALUES('home',$1,$2,'2027-02-01','2027-02-28')",
          [customer, plan],
        ),
      ),
      /policy|permission/,
    );
    await run("owner", (tx) =>
      tx.query(
        "INSERT INTO home_subscriptions(restaurant_id,customer_id,plan_id,starts_on,ends_on) VALUES('home',$1,$2,'2027-02-01','2027-02-28')",
        [customer, plan],
      ),
    );
    assert.equal(
      (await run("customer", (tx) => priceSnapshot(tx, "home", quote))).price
        .depositCents,
      0,
    );
    assert.equal(
      (
        await run("stranger", (tx) =>
          tx.query("SELECT id FROM home_subscriptions"),
        )
      ).rows.length,
      0,
    );
    const covered = [];
    for (const start of ["2027-02-01T10:00:00Z", "2027-02-03T10:00:00Z"]) {
      const vid = randomUUID();
      await db.query(
        "INSERT INTO home_visits(id,restaurant_id,beneficiary_id,service_name,starts_at,ends_at,price_cents,travel_cents,status,declared_minutes) VALUES($1,'home',$2,'Repas',$3::timestamptz,$3::timestamptz+interval '1 hour',3300,300,'completed',60)",
        [vid, bid, start],
      );
      await db.query(
        "UPDATE home_visits SET validated_minutes=60,billable_cents=3300 WHERE id=$1",
        [vid],
      );
      covered.push(
        (
          await db.query<{ included_minutes: number; billable_cents: number }>(
            "SELECT included_minutes,billable_cents FROM home_visits WHERE id=$1",
            [vid],
          )
        ).rows[0],
      );
    }
    assert.deepEqual(covered, [
      { included_minutes: 60, billable_cents: 300 },
      { included_minutes: 30, billable_cents: 1800 },
    ]);
    assert.equal(
      (
        await db.query<{ minutes: number }>(
          "SELECT sum(minutes)::int AS minutes FROM home_hour_ledger",
        )
      ).rows[0].minutes,
      90,
    );

    const supportCase = (
      await run("customer", (tx) =>
        tx.query<{ result: { id: string } }>(
          "SELECT app.home_customer_context_action('home',$1::jsonb) AS result",
          [
            JSON.stringify({
              action: "support",
              beneficiaryId: bid,
              subject: "Question sur une visite",
              body: "Pouvez-vous me rappeler ?",
            }),
          ],
        ),
      )
    ).rows[0].result.id;
    await run("owner", (tx) =>
      tx.query(
        "SELECT app.home_support_reply('home',$1,'Nous vous rappelons demain.')",
        [supportCase],
      ),
    );
    assert.equal(
      (
        await run("customer", (tx) =>
          tx.query("SELECT id FROM home_support_messages WHERE case_id=$1", [
            supportCase,
          ]),
        )
      ).rows.length,
      1,
    );
    await assert.rejects(
      run("stranger", (tx) =>
        tx.query(
          "SELECT app.home_support_reply('home',$1,'Message non autorisé')",
          [supportCase],
        ),
      ),
      /inaccessible/,
    );
    await db.query(
      "INSERT INTO home_relative_grants(restaurant_id,beneficiary_id,profile_id,granted_by) VALUES('home',$1,'stranger','owner')",
      [bid],
    );
    const relativeCase = (
      await run("stranger", (tx) =>
        tx.query<{ result: { id: string } }>(
          "SELECT app.home_customer_context_action('home',$1::jsonb) AS result",
          [
            JSON.stringify({
              action: "support",
              beneficiaryId: bid,
              subject: "Question du proche",
              body: "Une question sur cet accompagnement.",
            }),
          ],
        ),
      )
    ).rows[0].result.id;
    await db.query(
      "UPDATE home_relative_grants SET revoked_at=now() WHERE profile_id='stranger'",
    );
    assert.equal(
      (
        await run("stranger", (tx) =>
          tx.query<{ allowed: boolean }>(
            "SELECT app.home_can_view_support($1,'home') AS allowed",
            [relativeCase],
          ),
        )
      ).rows[0].allowed,
      false,
    );

    await db.query("UPDATE customers SET points=100 WHERE id=$1", [customer]);
    const rewardId = randomUUID();
    await db.query(
      "INSERT INTO loyalty_rewards(id,restaurant_id,name,points_cost,kind,value) VALUES($1,'home','Remise accompagnement',40,'fixed',500)",
      [rewardId],
    );
    const wallet = (
      await run("customer", (tx) =>
        tx.query<{ state: { points: number } }>(
          "SELECT app.home_loyalty_state('home') AS state",
        ),
      )
    ).rows[0].state;
    assert.equal(wallet.points, 100);
    const reward = await run(
      "customer",
      (tx) =>
        claimReward(
          tx,
          "home",
          {
            id: "customer",
            name: "Client",
            role: "WAITER",
            email: "customer@example.test",
          },
          { reward: rewardId, key: randomUUID() },
        ),
      "home",
      true,
    );
    const discountedInput = {
      beneficiaryId: bid,
      serviceId: service,
      startsAt: "2027-03-01T10:00:00Z",
      durationMinutes: 60,
      promoCode: reward.code,
    };
    const discounted = await run("customer", (tx) =>
      priceSnapshot(tx, "home", discountedInput),
    );
    assert.equal(discounted.price.totalCents, 1500);
    assert.equal(discounted.price.promoCodeRejected, false);
    const rewardPayload = {
      ...payload,
      startsAt: discountedInput.startsAt,
      endsAt: "2027-03-01T11:00:00Z",
      requestKey: randomUUID(),
      snapshot: discounted,
    };
    const rewardedVisit = (
      await run("customer", (tx) =>
        tx.query<{ id: string }>(
          "SELECT app.home_book('home',$1::jsonb) AS id",
          [JSON.stringify(rewardPayload)],
        ),
      )
    ).rows[0].id;
    assert.equal(
      (
        await db.query<{ status: string }>(
          "SELECT status FROM promo_codes WHERE code=$1",
          [reward.code],
        )
      ).rows[0].status,
      "redeemed",
    );
    await run("customer", (tx) =>
      tx.query("SELECT app.home_portal_action('home',$1::jsonb)", [
        JSON.stringify({ action: "cancel", visitId: rewardedVisit }),
      ]),
    );
    assert.equal(
      (
        await db.query<{ status: string }>(
          "SELECT status FROM promo_codes WHERE code=$1",
          [reward.code],
        )
      ).rows[0].status,
      "active",
    );
    assert.equal(
      (
        await run("customer", (tx) =>
          tx.query<{ state: { points: number } }>(
            "SELECT app.home_loyalty_state('home') AS state",
          ),
        )
      ).rows[0].state.points,
      60,
    );
  } finally {
    await db.close();
  }
});
