"use client";
import { useHomeText } from "./preferences";
import { useEffect, useState } from "react";
import { HomeActionForm, type HomeField } from "./action-form";
type Row = Record<string, unknown>;
type Data = {
  settings: Row | null;
  customers: Row[];
  plans: Row[];
  subscriptions: Row[];
  hours: Row[];
  beneficiaries: Row[];
  workers: Row[];
  services: Row[];
  weekly: Row[];
  absences: Row[];
  rules: Row[];
  reports: Row[];
  history: Row[];
  reviews: Row[];
  kpis: Row;
  profitability: Row[];
  payments: Row[];
  paymentVisits: Row[];
  deliveries: Row[];
  support: Row[];
  supportMessages: Row[];
};
const str = (r: Row, k: string) => String(r[k] ?? ""),
  num = (r: Row, k: string) => Number(r[k] ?? 0),
  tags = (r: Row, k: string) =>
    Array.isArray(r[k]) ? (r[k] as string[]).join(", ") : "";
export function HomeAdvancedCenter({ restaurant }: { restaurant: string }) {
  const t = useHomeText();

  const [inviteUrl, setInviteUrl] = useState("");
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState("");
  const endpoint = `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance`;
  async function refresh() {
    const r = await fetch(endpoint + "/operations", { cache: "no-store" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message ?? "Chargement impossible.");
    setData(d);
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, [restaurant]); // eslint-disable-line react-hooks/exhaustive-deps
  async function send(p: Record<string, unknown>) {
    const r = await fetch(endpoint + "/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message ?? "Opération impossible.");
    await refresh();
    if (d.url) setInviteUrl(location.origin + d.url);
    return d;
  }
  if (!data)
    return (
      <p role={error ? "alert" : "status"}>
        {error || "Chargement de la gestion avancée…"}
      </p>
    );
  const workerOptions = data.workers.map((w) => ({
    value: str(w, "id"),
    label: str(w, "name"),
  }));
  const cfg = data.settings ?? {};
  const capabilities = (cfg.capabilities ?? {
    booking: true,
    relatives: true,
    reports: true,
    billing: true,
  }) as Record<string, boolean>;
  const field = (
    name: string,
    label: string,
    value: unknown,
    type: HomeField["type"] = "text",
  ): HomeField => ({
    name,
    label,
    type,
    value: typeof value === "boolean" ? value : String(value ?? ""),
    required: false,
  });
  return (
    <div className="ha-advanced">
      <section>
        <h3>{t("Activité et rentabilité")}</h3>
        <div className="ha-metrics">
          {[
            ["total", "Interventions"],
            ["requested", "À affecter / confirmer"],
            ["awaiting_validation", "Durées à valider"],
          ].map(([key, label]) => (
            <p key={key}>
              <b>{num(data.kpis, key)}</b> {label}
            </p>
          ))}
        </div>
        <p>
          {t("Montants validés :")}
          {(num(data.kpis, "billed") / 100).toFixed(2)} {t("€")}
        </p>
        <table>
          <thead>
            <tr>
              <th>{t("Prestation")}</th>
              <th>{t("Visites")}</th>
              <th>{t("Montant validé")}</th>
              <th>{t("Coût estimé")}</th>
              <th>{t("Marge estimée")}</th>
            </tr>
          </thead>
          <tbody>
            {data.profitability.map((r) => (
              <tr key={str(r, "service_name")}>
                <td>{str(r, "service_name")}</td>
                <td>{num(r, "visits")}</td>
                <td>
                  {(num(r, "revenue") / 100).toFixed(2)} {t("€")}
                </td>
                <td>
                  {(num(r, "estimated_cost") / 100).toFixed(2)} {t("€")}
                </td>
                <td>
                  {(
                    (num(r, "revenue") - num(r, "estimated_cost")) /
                    100
                  ).toFixed(2)}{" "}
                  {t("€")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          {t(
            "Le coût estimé utilise le coût horaire actuel de l’intervenant et les durées validées.",
          )}
        </p>
        <a href={endpoint + "/export"}>
          {t("Exporter les interventions en CSV")}
        </a>
      </section>
      <section>
        <h3>{t("Configuration de l’agence")}</h3>
        <HomeActionForm
          action="settings"
          send={send}
          fields={[
            field(
              "timezone",
              "Fuseau horaire",
              cfg.timezone ?? "Europe/Madrid",
            ),
            field(
              "noticeHours",
              "Préavis de réservation (heures)",
              cfg.notice_hours ?? 24,
              "number",
            ),
            field(
              "cancellationHours",
              "Délai de modification client (heures)",
              cfg.cancellation_hours ?? 48,
              "number",
            ),
            field(
              "travelMinutes",
              "Temps entre deux interventions (minutes)",
              cfg.travel_minutes ?? 30,
              "number",
            ),
            field(
              "depositBps",
              "Acompte en %",
              Number(cfg.deposit_bps ?? 0) / 100,
              "number",
            ),
            ...Object.entries({
              booking: "Réservation en ligne",
              relatives: "Accès des proches",
              reports: "Comptes rendus",
              billing: "Facturation",
            }).map(([name, label]) =>
              field(name, label, capabilities[name], "checkbox"),
            ),
          ]}
          map={(p) => {
            const { booking, relatives, reports, billing, ...rest } = p;
            return {
              ...rest,
              depositBps: Math.round(Number(rest.depositBps) * 100),
              capabilities: { booking, relatives, reports, billing },
            };
          }}
        />
      </section>
      <section>
        <h3>{t("Dossiers bénéficiaires")}</h3>
        {inviteUrl && (
          <label>
            {t("Lien d’invitation valable 7 jours — à transmettre au proche")}
            <input
              readOnly
              value={inviteUrl}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
        {data.beneficiaries.map((b) => (
          <details key={str(b, "id")}>
            <summary>
              {str(b, "name")}
              {b.archived_at ? " — archivé" : ""}
            </summary>
            <HomeActionForm
              action="editBeneficiary"
              send={send}
              fixed={{ id: b.id }}
              fields={[
                field("name", "Nom", b.name),
                field("address", "Adresse", b.address),
                field(
                  "preferences",
                  "Préférences d’accompagnement",
                  b.preferences,
                  "textarea",
                ),
                field("language", "Langue souhaitée", b.language ?? "fr"),
                field("serviceArea", "Zone d’intervention", b.service_area),
                {
                  name: "preferredWorkerId",
                  label: "Intervenant préféré",
                  type: "select",
                  value: str(b, "preferred_worker_id"),
                  options: [
                    { value: "", label: "Aucune préférence" },
                    ...workerOptions,
                  ],
                },
                field(
                  "archived",
                  "Archiver ce dossier",
                  Boolean(b.archived_at),
                  "checkbox",
                ),
              ]}
              map={(p) => ({
                ...p,
                preferredWorkerId: p.preferredWorkerId || null,
              })}
            />
            <HomeActionForm
              action="inviteRelative"
              label="Autoriser ce proche"
              send={send}
              fixed={{ beneficiaryId: b.id }}
              fields={[
                {
                  name: "email",
                  label: "E-mail du proche à inviter",
                  type: "email",
                  required: true,
                },
              ]}
            />
          </details>
        ))}
      </section>
      <section>
        <h3>{t("Équipe et capacité")}</h3>
        {data.workers.map((w) => (
          <details key={str(w, "id")}>
            <summary>{str(w, "name")}</summary>
            <HomeActionForm
              action="editWorker"
              send={send}
              fixed={{ id: w.id }}
              fields={[
                field(
                  "languages",
                  "Langues (séparées par des virgules)",
                  tags(w, "languages"),
                  "tags",
                ),
                field(
                  "skills",
                  "Compétences (séparées par des virgules)",
                  tags(w, "skills"),
                  "tags",
                ),
                field("serviceArea", "Zone desservie", w.service_area),
                field(
                  "maxWeeklyMinutes",
                  "Capacité hebdomadaire en minutes",
                  w.max_weekly_minutes,
                  "number",
                ),
                field(
                  "costHourlyCents",
                  "Coût horaire en euros",
                  num(w, "cost_hourly_cents") / 100,
                  "number",
                ),
                field("active", "Intervenant actif", w.active, "checkbox"),
              ]}
              map={(p) => ({
                ...p,
                costHourlyCents: Math.round(Number(p.costHourlyCents) * 100),
              })}
            />
            <HomeActionForm
              action="weekly"
              label="Ajouter une plage hebdomadaire"
              send={send}
              fixed={{ workerId: w.id }}
              fields={[
                {
                  name: "weekday",
                  label: "Jour",
                  type: "select",
                  value: "0",
                  options: [
                    "Lundi",
                    "Mardi",
                    "Mercredi",
                    "Jeudi",
                    "Vendredi",
                    "Samedi",
                    "Dimanche",
                  ].map((label, i) => ({ label, value: String(i) })),
                },
                {
                  name: "startsLocal",
                  label: "Début",
                  type: "time",
                  required: true,
                },
                {
                  name: "endsLocal",
                  label: "Fin",
                  type: "time",
                  required: true,
                },
              ]}
              map={(p) => ({ ...p, weekday: Number(p.weekday) })}
            />
            <ul>
              {data.weekly
                .filter((a) => a.worker_id === w.id)
                .map((a) => (
                  <li key={str(a, "id")}>
                    {
                      [
                        "Lundi",
                        "Mardi",
                        "Mercredi",
                        "Jeudi",
                        "Vendredi",
                        "Samedi",
                        "Dimanche",
                      ][num(a, "weekday")]
                    }{" "}
                    {str(a, "starts_local")}
                    {t("–")}
                    {str(a, "ends_local")}{" "}
                    <button
                      onClick={() =>
                        void send({ action: "removeWeekly", id: a.id }).catch(
                          (e) => setError(e.message),
                        )
                      }
                    >
                      {t("Supprimer la plage")}
                    </button>
                  </li>
                ))}
            </ul>
          </details>
        ))}
      </section>
      <section>
        <h3>{t("Demandes d’absence")}</h3>
        <ul>
          {data.absences.map((a) => (
            <li key={str(a, "id")}>
              {workerOptions.find((w) => w.value === a.worker_id)?.label}{" "}
              {t("—")} {new Date(str(a, "starts_at")).toLocaleString("fr-FR")}{" "}
              {t("→")} {new Date(str(a, "ends_at")).toLocaleString("fr-FR")}{" "}
              {t("—")} {str(a, "status")}
              <p>{str(a, "note")}</p>
              {a.status === "requested" && (
                <div>
                  {[
                    ["approved", "Approuver"],
                    ["rejected", "Refuser"],
                  ].map(([status, label]) => (
                    <button
                      key={status}
                      onClick={() =>
                        void send({
                          action: "decideAbsence",
                          id: a.id,
                          status,
                        }).catch((e) => setError(e.message))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>{t("Catalogue et tarifs")}</h3>
        {data.services.map((s) => (
          <details key={str(s, "id")}>
            <summary>{str(s, "name")}</summary>
            <HomeActionForm
              action="editService"
              send={send}
              fixed={{ id: s.id }}
              fields={[
                field("name", "Prestation", s.name),
                field("category", "Catégorie", s.category),
                field("description", "Description", s.description, "textarea"),
                field(
                  "hourlyCents",
                  "Tarif horaire en euros",
                  num(s, "hourly_cents") / 100,
                  "number",
                ),
                field(
                  "minimumMinutes",
                  "Durée minimale en minutes",
                  s.minimum_minutes,
                  "number",
                ),
                field(
                  "travelCents",
                  "Déplacement en euros",
                  num(s, "travel_cents") / 100,
                  "number",
                ),
                field(
                  "roundingMinutes",
                  "Arrondi de facturation en minutes",
                  s.rounding_minutes,
                  "number",
                ),
                field("taxBps", "TVA en %", num(s, "tax_bps") / 100, "number"),
                field(
                  "pricesIncludeTax",
                  "Tarif saisi TTC",
                  s.prices_include_tax,
                  "checkbox",
                ),
                field("active", "Prestation active", s.active, "checkbox"),
              ]}
              map={(p) => ({
                ...p,
                hourlyCents: Math.round(Number(p.hourlyCents) * 100),
                travelCents: Math.round(Number(p.travelCents) * 100),
                taxBps: Math.round(Number(p.taxBps) * 100),
              })}
            />
          </details>
        ))}
      </section>
      <section>
        <h3>{t("Promotions et majorations")}</h3>
        <HomeActionForm
          action="pricingRule"
          label="Ajouter la règle"
          send={send}
          fields={[
            field("name", "Nom de la règle", ""),
            {
              name: "kind",
              label: "Type",
              type: "select",
              value: "discount",
              options: [
                { value: "discount", label: "Remise automatique" },
                { value: "promo_code", label: "Code promotionnel" },
                { value: "surcharge", label: "Majoration selon le jour" },
              ],
            },
            field("percent", "Pourcentage", 10, "number"),
            {
              name: "ruleType",
              label: "Mode de calcul",
              type: "select",
              value: "percent_off",
              options: [
                { value: "percent_off", label: "Remise en pourcentage" },
                { value: "fixed_off", label: "Remise fixe en euros" },
                {
                  value: "min_duration_discount",
                  label: "Remise selon la durée",
                },
                { value: "weekday_percent", label: "Majoration selon le jour" },
                {
                  value: "time_window_percent",
                  label: "Majoration selon l’horaire",
                },
              ],
            },
            field("amount", "Montant de la remise fixe en euros", 0, "number"),
            field(
              "minMinutes",
              "Durée minimale pour la remise (minutes)",
              120,
              "number",
            ),
            {
              name: "from",
              label: "Début de la plage majorée",
              type: "time",
              value: "20:00",
            },
            {
              name: "to",
              label: "Fin de la plage majorée",
              type: "time",
              value: "23:00",
            },
            {
              name: "weekdays",
              label: "Jour concerné par la majoration",
              type: "select",
              value: "6",
              options: [
                "Lundi",
                "Mardi",
                "Mercredi",
                "Jeudi",
                "Vendredi",
                "Samedi",
                "Dimanche",
              ].map((label, i) => ({ label, value: String(i) })),
            },
            field("code", "Code promotionnel", ""),
            field("priority", "Ordre d’application", 0, "number"),
          ]}
          map={(p) => {
            const {
              percent,
              weekdays,
              ruleType,
              amount,
              minMinutes,
              from,
              to,
              ...rest
            } = p;
            const type = String(ruleType);
            const percent_bps = Math.round(Number(percent) * 100);
            const params =
              type === "fixed_off"
                ? { type, amount_cents: Math.round(Number(amount) * 100) }
                : type === "min_duration_discount"
                  ? { type, min_minutes: Number(minMinutes), percent_bps }
                  : type === "weekday_percent"
                    ? { type, weekdays: [Number(weekdays)], percent_bps }
                    : type === "time_window_percent"
                      ? { type, from, to, percent_bps }
                      : { type: "percent_off", percent_bps };
            return {
              ...rest,
              kind: ["weekday_percent", "time_window_percent"].includes(type)
                ? "surcharge"
                : p.kind === "promo_code"
                  ? "promo_code"
                  : "discount",
              params,
            };
          }}
        />
        <ul>
          {data.rules.map((r) => (
            <li key={str(r, "id")}>
              {str(r, "name")} {str(r, "code")}{" "}
              <button
                onClick={() =>
                  void send({ action: "disableRule", id: r.id }).catch((e) =>
                    setError(e.message),
                  )
                }
              >
                {t("Désactiver")}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>{t("Comptes rendus et incidents")}</h3>
        <ul>
          {data.reports.map((r) => (
            <li key={str(r, "id")}>
              <strong>{str(r, "kind")}</strong> {t("—")}{" "}
              {new Date(str(r, "created_at")).toLocaleString("fr-FR")}
              <p>{str(r, "body")}</p>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>{t("Acomptes et remboursements")}</h3>
        <HomeActionForm
          action="recordOfflineDeposit"
          label="Déclarer l’acompte reçu"
          send={send}
          fields={[
            {
              name: "visitId",
              label: "Intervention",
              type: "select",
              options: data.paymentVisits.map((v) => ({
                value: str(v, "id"),
                label: `${str(v, "service_name")} — ${new Date(str(v, "starts_at")).toLocaleString("fr-FR")}`,
              })),
              required: true,
            },
            {
              name: "method",
              label: "Moyen d’encaissement",
              type: "select",
              value: "cash",
              options: [
                { value: "cash", label: "Espèces" },
                { value: "bank", label: "Virement" },
              ],
            },
            {
              name: "confirmed",
              label: "Je confirme avoir reçu cet acompte",
              type: "checkbox",
            },
          ]}
        />
        <ul>
          {data.payments.map((p) => (
            <li key={str(p, "id")}>
              {(num(p, "amount") / 100).toFixed(2)} {t("€ —")}
              {str(p, "status")}
              {p.status === "paid" && !p.invoice_payment_id && (
                <button
                  onClick={() =>
                    void send({
                      action: "allocateDeposit",
                      paymentId: p.id,
                    }).catch((e) => setError(e.message))
                  }
                >
                  {t("Rapprocher avec la facture émise")}
                </button>
              )}
              {["paid", "refund_pending"].includes(str(p, "status")) && (
                <button
                  onClick={async () => {
                    try {
                      const r = await fetch(endpoint + "/refund", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ paymentId: p.id }),
                      });
                      const d = await r.json();
                      if (!r.ok)
                        throw new Error(
                          d.error?.message ?? "Remboursement impossible.",
                        );
                      await refresh();
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Erreur");
                    }
                  }}
                >
                  {t("Rembourser l’acompte")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>{t("Forfaits d’accompagnement")}</h3>
        <p>
          {t(
            "Enregistrez les forfaits contractualisés et réglés séparément. Les minutes couvertes se déduisent à la validation des interventions ; les déplacements restent facturables.",
          )}
        </p>
        <HomeActionForm
          action="plan"
          label="Créer le forfait"
          send={send}
          fields={[
            field("name", "Nom du forfait", ""),
            field("priceCents", "Prix du forfait en euros", 0, "number"),
            field(
              "minutesPerWeek",
              "Minutes incluses par semaine",
              60,
              "number",
            ),
            {
              name: "status",
              label: "Statut",
              type: "select",
              value: "draft",
              options: [
                { value: "draft", label: "Brouillon" },
                { value: "active", label: "Actif" },
                { value: "archived", label: "Archivé" },
              ],
            },
            field(
              "businessValidated",
              "Conditions commerciales vérifiées",
              false,
              "checkbox",
            ),
          ]}
          map={(p) => ({
            ...p,
            priceCents: Math.round(Number(p.priceCents) * 100),
          })}
        />
        <ul>
          {data.plans.map((p) => (
            <li key={str(p, "id")}>
              {str(p, "name")} {t("—")}
              {(num(p, "price_cents") / 100).toFixed(2)} {t("€ —")}{" "}
              {num(p, "minutes_per_week")} {t("min/semaine —")}
              {str(p, "status")}
            </li>
          ))}
        </ul>
        <HomeActionForm
          action="subscribe"
          label="Enregistrer la souscription"
          send={send}
          fields={[
            {
              name: "customerId",
              label: "Client",
              type: "select",
              options: data.customers.map((c) => ({
                value: str(c, "id"),
                label: str(c, "name"),
              })),
              required: true,
            },
            {
              name: "planId",
              label: "Forfait actif",
              type: "select",
              options: data.plans
                .filter((p) => p.status === "active")
                .map((p) => ({ value: str(p, "id"), label: str(p, "name") })),
              required: true,
            },
            {
              name: "startsOn",
              label: "Début de validité",
              type: "date",
              required: true,
            },
            {
              name: "endsOn",
              label: "Fin de validité",
              type: "date",
              required: true,
            },
            field(
              "confirmed",
              "Je confirme le contrat et la prise en charge du règlement de ce forfait",
              false,
              "checkbox",
            ),
          ]}
        />
        <ul>
          {data.subscriptions.map((s) => (
            <li key={str(s, "id")}>
              {
                data.customers.find((c) => c.id === s.customer_id)
                  ?.name as string
              }{" "}
              {t("—")}
              {data.plans.find((p) => p.id === s.plan_id)?.name as string}{" "}
              {t("—")} {str(s, "starts_on")} {t("→")}
              {str(s, "ends_on")} {t("—")}
              {str(s, "status")}
              {s.status === "active" && (
                <button
                  onClick={() =>
                    void send({ action: "cancelSubscription", id: s.id }).catch(
                      (e) => setError(e.message),
                    )
                  }
                >
                  {t("Arrêter ce forfait")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>{t("Support et demandes de données")}</h3>
        <ul>
          {data.support.map((c) => (
            <li key={str(c, "id")}>
              <strong>{str(c, "subject")}</strong> {t("—")}
              {str(c, "status")}
              <p>{str(c, "description")}</p>
              <HomeActionForm
                action="resolveSupport"
                fixed={{ caseId: c.id }}
                send={send}
                label="Mettre à jour le dossier"
                fields={[
                  {
                    name: "status",
                    label: "Statut",
                    type: "select",
                    value: str(c, "status"),
                    options: [
                      { value: "open", label: "Ouvert" },
                      { value: "in_progress", label: "En cours" },
                      { value: "resolved", label: "Résolu" },
                      { value: "closed", label: "Clôturé" },
                    ],
                  },
                  {
                    name: "resolution",
                    label: "Résolution partagée avec le client",
                    type: "textarea",
                    value: str(c, "resolution"),
                  },
                ]}
              />
              <ul>
                {data.supportMessages
                  .filter((m) => m.case_id === c.id)
                  .map((m) => (
                    <li key={str(m, "id")}>{str(m, "body")}</li>
                  ))}
              </ul>
              {c.status !== "closed" && (
                <HomeActionForm
                  action="supportReply"
                  fixed={{ caseId: c.id }}
                  send={send}
                  label="Répondre au client"
                  fields={[
                    {
                      name: "body",
                      label: "Réponse visible par le client",
                      type: "textarea",
                      required: true,
                      max: 2000,
                    },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>{t("Suivi des notifications")}</h3>
        <ul>
          {data.deliveries.map((d) => (
            <li key={str(d, "id")}>
              {str(d, "recipient")} {t("—")}
              {str(d, "status")} {str(d, "error")}
              {d.status !== "sent" && (
                <button
                  onClick={() =>
                    void send({
                      action: "retryNotification",
                      visitId: d.visit_id,
                    }).catch((e) => setError(e.message))
                  }
                >
                  {t("Reprogrammer l’envoi")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
