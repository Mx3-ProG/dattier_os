import { z } from "zod";
import { homeActor } from "./access";
import { one, rows } from "@/infrastructure/database/db";
import { invoicePdf, type DocumentInvoice } from "@/features/billing/public";
import { authenticated } from "@/features/platform/public";
import { requireHomeStaff } from "./operations";
const icsText = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
const stamp = (s: string) =>
  new Date(s)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
export function calendarEvent(v: {
  id: string;
  service_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
}) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Studio OS//Home Assistance//FR",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${v.id}@studio-os`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(v.starts_at)}`,
    `DTEND:${stamp(v.ends_at)}`,
    `SUMMARY:${icsText(v.service_name)}`,
    `STATUS:${v.status === "cancelled" ? "CANCELLED" : v.status === "requested" ? "TENTATIVE" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return (
    lines
      .map((line) => {
        const parts: string[] = [];
        let current = "";
        for (const char of line) {
          if (Buffer.byteLength(current + char) > 70) {
            parts.push(current);
            current = " " + char;
          } else current += char;
        }
        parts.push(current);
        return parts.join("\r\n");
      })
      .join("\r\n") + "\r\n"
  );
}
export async function homeCalendar(restaurant: string, visitId: string) {
  z.string().uuid().parse(visitId);
  return homeActor(restaurant, async (db) =>
    calendarEvent(
      await one(
        db,
        "SELECT id,service_name,starts_at,ends_at,status FROM home_visits WHERE id=$1 AND restaurant_id=$2",
        [visitId, restaurant],
      ),
    ),
  );
}
export async function homeInvoice(restaurant: string, visitId: string) {
  z.string().uuid().parse(visitId);
  const doc = await homeActor(
    restaurant,
    async (db) =>
      (
        await one<{ doc: DocumentInvoice | null }>(
          db,
          "SELECT app.home_invoice_document($1,$2) AS doc",
          [restaurant, visitId],
        )
      ).doc,
  );
  if (!doc) throw new Error("Facture non émise ou inaccessible.");
  return invoicePdf(doc);
}
export function csvCell(value: unknown) {
  let text = String(value ?? "");
  if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
export async function homeExport(restaurant: string) {
  return authenticated(restaurant, async (db) => {
    await requireHomeStaff(db, restaurant, true);
    const data = await rows<{
      beneficiary: string;
      worker: string;
      service_name: string;
      starts_at: string;
      ends_at: string;
      status: string;
      validated_minutes: number | null;
      billable_cents: number | null;
      invoice_id: string | null;
    }>(
      db,
      "SELECT b.name AS beneficiary,p.name AS worker,v.service_name,v.starts_at,v.ends_at,v.status,v.validated_minutes,v.billable_cents,v.invoice_id FROM home_visits v JOIN home_beneficiaries b ON b.id=v.beneficiary_id AND b.restaurant_id=v.restaurant_id LEFT JOIN home_workers w ON w.id=v.worker_id AND w.restaurant_id=v.restaurant_id LEFT JOIN profiles p ON p.id=w.profile_id WHERE v.restaurant_id=$1 ORDER BY v.starts_at",
      [restaurant],
    );
    return (
      "\uFEFF" +
      [
        [
          "Bénéficiaire",
          "Intervenant",
          "Prestation",
          "Début",
          "Fin",
          "Statut",
          "Minutes validées",
          "Montant TTC en euros",
          "Facture",
        ],
        ...data.map((v) => [
          v.beneficiary,
          v.worker,
          v.service_name,
          v.starts_at,
          v.ends_at,
          v.status,
          v.validated_minutes,
          v.billable_cents === null ? "" : (v.billable_cents / 100).toFixed(2),
          v.invoice_id,
        ]),
      ]
        .map((row) => row.map(csvCell).join(";"))
        .join("\r\n")
    );
  });
}

/** Export des données accessibles à ce compte, sans la limite de pagination de l’écran. */
export async function homeDataExport(restaurant: string) {
  return homeActor(restaurant, async (db, user) => ({
    exportedAt: new Date().toISOString(),
    account: { id: user.id, name: user.name, email: user.email },
    beneficiaries: await rows(
      db,
      "SELECT id,name,address,preferences,language FROM home_beneficiaries WHERE restaurant_id=$1",
      [restaurant],
    ),
    addresses: await rows(
      db,
      "SELECT beneficiary_id,label,address FROM home_addresses WHERE restaurant_id=$1",
      [restaurant],
    ),
    visits: await rows(
      db,
      "SELECT id,beneficiary_id,service_name,starts_at,ends_at,status,declared_minutes,validated_minutes,included_minutes,report FROM home_visits WHERE restaurant_id=$1 ORDER BY starts_at",
      [restaurant],
    ),
    reports: await rows(
      db,
      "SELECT visit_id,kind,body,created_at FROM home_reports WHERE restaurant_id=$1 ORDER BY created_at",
      [restaurant],
    ),
    payments: await rows(
      db,
      "SELECT visit_id,amount,currency,status,paid_at FROM home_payments WHERE restaurant_id=$1 ORDER BY created_at",
      [restaurant],
    ),
    support: (
      await one<{ cases: unknown[] }>(
        db,
        "SELECT app.home_customer_support_state($1) AS cases",
        [restaurant],
      )
    ).cases,
    supportMessages: await rows(
      db,
      "SELECT case_id,body,created_at FROM home_support_messages WHERE restaurant_id=$1 ORDER BY created_at",
      [restaurant],
    ),
    notifications: await rows(
      db,
      "SELECT message,read_at,created_at FROM home_notifications WHERE restaurant_id=$1 AND profile_id=$2 ORDER BY created_at",
      [restaurant, user.id],
    ),
    subscriptions: await rows(
      db,
      "SELECT plan_id,starts_on,ends_on,status FROM home_subscriptions WHERE restaurant_id=$1",
      [restaurant],
    ),
  }));
}
