"use client";
import { HomePreferences, useHomeText } from "./preferences";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import "./home-assistance.css";
import { HomeBookingWizard } from "./booking-wizard";
import { HomeActionForm } from "./action-form";
import type { HomeLoyalty } from "@/features/commerce/public";
import type { HomeCatalog } from "@/features/home-assistance/public";

type Beneficiary = {
  id: string;
  name: string;
  address: string;
  preferences?: string;
};
type Visit = {
  id: string;
  beneficiary_id: string;
  worker_id: string | null;
  service_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
  declared_minutes: number | null;
  validated_minutes: number | null;
  progress: string;
  price_cents: number;
  pricing_snapshot: { price: { depositCents: number } } | null;
  invoice_id: string | null;
  included_minutes: number;
  billable_cents: number | null;
};
type Service = {
  id: string;
  name: string;
  hourly_cents: number;
  minimum_minutes: number;
  travel_cents: number;
};
const statuses: Record<string, string> = {
  requested: "À confirmer",
  confirmed: "Confirmée",
  in_progress: "En cours",
  completed: "Terminée",
  cancelled: "Annulée",
};
function HomePortalContent({
  restaurant,
  data,
}: {
  restaurant: string;
  data: {
    beneficiaries: Beneficiary[];
    visits: Visit[];
    services: Service[];
    workerIds: string[];
    catalog: HomeCatalog;
    loyalty: HomeLoyalty | null;
    addresses: {
      id: string;
      beneficiary_id: string;
      label: string;
      address: string;
    }[];
    absences: {
      id: string;
      starts_at: string;
      ends_at: string;
      status: string;
      note: string;
    }[];
    reports: { id: string; visit_id: string; kind: string; body: string }[];
    history: {
      id: string;
      visit_id: string;
      status: string;
      progress: string;
      created_at: string;
    }[];
    payments: {
      id: string;
      visit_id: string;
      amount: number;
      status: string;
    }[];
    support: {
      id: string;
      subject: string;
      description: string;
      status: string;
      resolution: string;
    }[];
    supportMessages: {
      id: string;
      case_id: string;
      body: string;
      from_team: boolean;
      created_at: string;
    }[];
    notifications: {
      id: string;
      message: string;
      read_at: string | null;
      created_at: string;
    }[];
    notificationPreferences: {
      locale: string;
      email_enabled: boolean;
      reminders_enabled: boolean;
    } | null;
    subscriptions: {
      id: string;
      name: string;
      minutes_per_week: number;
      starts_on: string;
      ends_on: string;
      status: string;
    }[];
    hours: {
      subscription_id: string;
      visit_id: string;
      minutes: number;
      created_at: string;
    }[];
    reviews: { visit_id: string; stars: number; body: string }[];
  };
}) {
  const t = useHomeText();

  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine)
        router.refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [router]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [calendar, setCalendar] = useState("all");
  const [period, setPeriod] = useState("upcoming");
  const isWorker = data.workerIds.length > 0;
  async function send(payload: Record<string, unknown>) {
    setError("");
    setSent(false);
    setBusy(true);
    try {
      const response = await fetch(
        `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/portal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "Enregistrement impossible.");
      setSent(true);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setBusy(false);
    }
  }
  async function post(payload: Record<string, unknown>) {
    const res = await fetch(
      `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/portal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    const body = await res.json();
    if (!res.ok)
      throw new Error(body.error?.message ?? "Enregistrement impossible.");
    router.refresh();
    return body;
  }
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const visits = data.visits
    .filter(
      (v) =>
        calendar === "all" ||
        (Date.parse(v.starts_at) >= startOfDay.getTime() &&
          Date.parse(v.starts_at) <
            startOfDay.getTime() + (calendar === "day" ? 1 : 7) * 86400000),
    )
    .filter(
      (v) =>
        period === "all" ||
        (period === "history"
          ? ["completed", "cancelled"].includes(v.status)
          : !["completed", "cancelled"].includes(v.status)),
    );
  return (
    <main className="home-assistance home-portal">
      <header>
        <span className="ha-eyebrow">{t("HOME ASSISTANCE")}</span>
        <h1>
          {isWorker
            ? "Mon espace intervenant"
            : "Mon accompagnement à domicile"}
        </h1>
        <p>
          {isWorker
            ? "Vos interventions, les coordonnées utiles et vos comptes rendus."
            : "Retrouvez vos bénéficiaires, demandez une prestation et suivez les interventions."}
        </p>
      </header>
      {error && <p role="alert">{error}</p>}
      {sent && <p role="status">{t("Enregistrement effectué.")}</p>}
      {data.loyalty && !isWorker && (
        <section>
          <h2>{t("Mes points et récompenses")}</h2>
          <p>
            <strong>{data.loyalty.points}</strong> {t("points disponibles")}
          </p>
          {!data.loyalty.consent && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await fetch(
                    `/api/store/${encodeURIComponent(restaurant)}/loyalty-join`,
                    {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: "{}",
                    },
                  );
                  const d = await r.json();
                  if (!r.ok)
                    throw new Error(d.error?.message ?? "Adhésion impossible.");
                  router.refresh();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Erreur");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("Adhérer au programme de fidélité")}
            </button>
          )}
          <ul>
            {data.loyalty.rewards.map((r) => (
              <li key={r.id}>
                {r.name} {t("—")}
                {r.points} {t("points ·")}
                {(r.value / 100).toFixed(2)} {t("€ de remise")}{" "}
                <button
                  disabled={
                    busy ||
                    !data.loyalty?.consent ||
                    data.loyalty.points < r.points
                  }
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const response = await fetch(
                        `/api/store/${encodeURIComponent(restaurant)}/reward`,
                        {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            reward: r.id,
                            key: crypto.randomUUID(),
                          }),
                        },
                      );
                      const d = await response.json();
                      if (!response.ok)
                        throw new Error(
                          d.error?.message ?? "Échange impossible.",
                        );
                      router.refresh();
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Erreur");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t("Échanger mes points")}
                </button>
              </li>
            ))}
          </ul>
          <p>
            {t(
              "Utilisez votre code dans le champ « Code promotionnel » lors de la réservation.",
            )}
          </p>
          <ul>
            {data.loyalty.codes.map((c) => (
              <li key={c.code}>
                <strong>{c.code}</strong> {t("—")}
                {(c.value / 100).toFixed(2)} {t("€ · valable jusqu’au")}
                {c.expiresOn}
              </li>
            ))}
          </ul>
          <details>
            <summary>{t("Historique des points")}</summary>
            <ul>
              {data.loyalty.history.map((h, i) => (
                <li key={i}>
                  {h.points > 0 ? "+" : ""}
                  {h.points} {t("—")}
                  {h.reason} {t("·")}{" "}
                  {new Date(h.created_at).toLocaleDateString("fr-FR")}
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
      <section>
        <h2>
          {t("Mes notifications")}{" "}
          {data.notifications.filter((n) => !n.read_at).length > 0 && (
            <span className="ha-status">
              {data.notifications.filter((n) => !n.read_at).length}
            </span>
          )}
        </h2>
        <button
          disabled={busy}
          onClick={() => void send({ action: "readNotifications" })}
        >
          {t("Tout marquer comme lu")}
        </button>
        <ul>
          {data.notifications.map((n) => (
            <li key={n.id}>
              <strong>
                {t(statuses[n.message.split(": ").at(-1) ?? ""] ?? n.message)}
              </strong>{" "}
              {t("—")}
              {new Date(n.created_at).toLocaleString("fr-FR")}
              {n.read_at ? "" : " · Nouveau"}
            </li>
          ))}
        </ul>
        <details>
          <summary>{t("Préférences de notification")}</summary>
          <HomeActionForm
            action="notificationPreferences"
            send={post}
            fields={[
              {
                name: "locale",
                label: "Langue",
                type: "select",
                value: data.notificationPreferences?.locale ?? "fr",
                options: [
                  { value: "fr", label: "Français" },
                  { value: "en", label: "English" },
                  { value: "es", label: "Español" },
                  { value: "de", label: "Deutsch" },
                  { value: "sv", label: "Svenska" },
                ],
              },
              {
                name: "emailEnabled",
                label: "Recevoir les e-mails de suivi",
                type: "checkbox",
                value: data.notificationPreferences?.email_enabled ?? true,
              },
              {
                name: "remindersEnabled",
                label: "Recevoir les rappels avant intervention",
                type: "checkbox",
                value: data.notificationPreferences?.reminders_enabled ?? true,
              },
            ]}
          />
        </details>
      </section>
      {!isWorker && data.subscriptions.length > 0 && (
        <section>
          <h2>{t("Mes forfaits")}</h2>
          <p>
            {t(
              "Les heures couvertes sont déduites après validation de la durée réalisée. Le prix de réservation est affiché avant cette déduction.",
            )}
          </p>
          <ul>
            {data.subscriptions.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong> {t("—")}
                {s.minutes_per_week} {t("min/semaine ·")} {s.starts_on} {t("→")}
                {s.ends_on} {t("·")}
                {s.status}
                <p>
                  {t("Minutes utilisées :")}{" "}
                  {data.hours
                    .filter((h) => h.subscription_id === s.id)
                    .reduce((sum, h) => sum + h.minutes, 0)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>
          {isWorker ? "Domiciles de mes interventions" : "Mes bénéficiaires"}
        </h2>
        <ul>
          {data.beneficiaries.map((b) => (
            <li key={b.id}>
              <strong>{b.name}</strong>
              <p>{b.address}</p>
              {!isWorker && (
                <details>
                  <summary>{t("Préférences, adresses et contact")}</summary>
                  <HomeActionForm
                    action="preferences"
                    fixed={{ beneficiaryId: b.id }}
                    send={post}
                    fields={[
                      {
                        name: "preferences",
                        label: "Préférences d’accompagnement",
                        type: "textarea",
                        value: b.preferences ?? "",
                      },
                      {
                        name: "language",
                        label: "Langue souhaitée",
                        value: "fr",
                      },
                    ]}
                  />
                  <HomeActionForm
                    action="address"
                    fixed={{ beneficiaryId: b.id }}
                    send={post}
                    label="Ajouter une adresse"
                    fields={[
                      {
                        name: "label",
                        label: "Nom de cette adresse",
                        required: true,
                      },
                      {
                        name: "address",
                        label: "Adresse complète",
                        required: true,
                      },
                    ]}
                  />
                  <ul>
                    {data.addresses
                      .filter((a) => a.beneficiary_id === b.id)
                      .map((a) => (
                        <li key={a.id}>
                          {a.label} {t("—")}
                          {a.address}{" "}
                          <button
                            disabled={busy}
                            onClick={() =>
                              void send({
                                action: "useAddress",
                                beneficiaryId: b.id,
                                addressId: a.id,
                              })
                            }
                          >
                            {t("Utiliser cette adresse")}
                          </button>
                        </li>
                      ))}
                  </ul>
                  <HomeActionForm
                    action="support"
                    fixed={{ beneficiaryId: b.id }}
                    send={post}
                    label="Contacter l’équipe"
                    fields={[
                      { name: "subject", label: "Objet", required: true },
                      {
                        name: "body",
                        label: "Votre message",
                        type: "textarea",
                        required: true,
                      },
                    ]}
                  />
                  <button
                    disabled={busy}
                    onClick={() =>
                      void send({
                        action: "deletionRequest",
                        beneficiaryId: b.id,
                      })
                    }
                  >
                    {t("Demander la suppression de ce dossier")}
                  </button>
                  <p>
                    {t(
                      "Cette demande est examinée par l’agence avant tout effacement.",
                    )}
                  </p>
                </details>
              )}
            </li>
          ))}
        </ul>
        {!data.beneficiaries.length && (
          <p>{t("Aucun domicile accessible pour le moment.")}</p>
        )}
      </section>
      {!isWorker && (
        <section>
          <h2>{t("Ajouter un bénéficiaire")}</h2>
          <p>
            {t(
              "Ajoutez votre propre dossier ou celui d’une personne que vous accompagnez.",
            )}
          </p>
          <HomeActionForm
            action="enroll"
            send={post}
            label="Créer le dossier"
            fields={[
              { name: "name", label: "Nom du bénéficiaire", required: true },
              { name: "address", label: "Adresse du domicile", required: true },
            ]}
          />
        </section>
      )}
      {!isWorker && data.services.length > 0 && (
        <HomeBookingWizard
          restaurant={restaurant}
          catalog={data.catalog}
          beneficiaries={data.beneficiaries}
          onDone={() => router.refresh()}
        />
      )}
      {isWorker && (
        <section>
          <h2>{t("Mes demandes d’absence")}</h2>
          <HomeActionForm
            action="absence"
            label="Demander une absence"
            send={post}
            fields={[
              {
                name: "startsAt",
                label: "Début",
                type: "datetime-local",
                required: true,
              },
              {
                name: "endsAt",
                label: "Fin",
                type: "datetime-local",
                required: true,
              },
              {
                name: "kind",
                label: "Motif",
                type: "select",
                value: "leave",
                options: [
                  { value: "leave", label: "Congé" },
                  { value: "training", label: "Formation" },
                  { value: "other", label: "Autre" },
                ],
              },
              {
                name: "note",
                label: "Précision (facultative)",
                type: "textarea",
              },
            ]}
          />
          <ul>
            {data.absences.map((a) => (
              <li key={a.id}>
                {new Date(a.starts_at).toLocaleDateString("fr-FR")} {t("→")}{" "}
                {new Date(a.ends_at).toLocaleDateString("fr-FR")} {t("—")}{" "}
                {{
                  requested: "En attente",
                  approved: "Approuvée",
                  rejected: "Refusée",
                }[a.status] ?? a.status}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <div className="ha-section-heading">
          <h2>{isWorker ? "Mes interventions" : "Suivi des interventions"}</h2>
          <select
            aria-label={t("Vue du planning")}
            value={calendar}
            onChange={(e) => setCalendar(e.target.value)}
          >
            <option value="all">{t("Toutes les dates")}</option>
            <option value="day">{t("Aujourd’hui")}</option>
            <option value="week">{t("Les 7 prochains jours")}</option>
          </select>
          <select
            aria-label={t("Période des interventions")}
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          >
            <option value="upcoming">{t("À venir et en cours")}</option>
            <option value="history">{t("Historique")}</option>
            <option value="all">{t("Toutes")}</option>
          </select>
        </div>
        {!visits.length && <p>{t("Aucune intervention dans cette vue.")}</p>}
        <ul>
          {visits.map((v) => {
            const assigned =
              v.worker_id !== null && data.workerIds.includes(v.worker_id);
            return (
              <li key={v.id}>
                <div className="ha-section-heading">
                  <strong>{v.service_name}</strong>
                  <span className="ha-status">
                    {t(statuses[v.status] ?? v.status)}
                  </span>
                </div>
                <p>
                  {new Date(v.starts_at).toLocaleString("fr-FR")} {t("—")}{" "}
                  {new Date(v.ends_at).toLocaleTimeString("fr-FR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                <p>
                  {
                    data.beneficiaries.find((b) => b.id === v.beneficiary_id)
                      ?.name
                  }
                </p>
                {v.included_minutes > 0 && (
                  <p>
                    {v.included_minutes}{" "}
                    {t(
                      "minutes couvertes par votre forfait · montant à facturer :",
                    )}{" "}
                    {((v.billable_cents ?? 0) / 100).toFixed(2)} {t("€")}
                  </p>
                )}
                {v.validated_minutes !== null && (
                  <p>
                    {v.validated_minutes} {t("min validées")}
                  </p>
                )}
                <a
                  href={`/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/calendar?visitId=${v.id}`}
                >
                  {t("Ajouter au calendrier")}
                </a>
                {!isWorker && (
                  <>
                    <p>
                      {t("Montant prévu :")}
                      {(v.price_cents / 100).toFixed(2)} {t("€")}
                    </p>
                    {v.pricing_snapshot &&
                      v.pricing_snapshot.price.depositCents >= 50 &&
                      !data.payments.some(
                        (p) => p.visit_id === v.id && p.status === "paid",
                      ) &&
                      ["requested", "confirmed"].includes(v.status) && (
                        <button
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const r = await fetch(
                                `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/checkout`,
                                {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                  },
                                  body: JSON.stringify({ visitId: v.id }),
                                },
                              );
                              const d = await r.json();
                              if (!r.ok)
                                throw new Error(
                                  d.error?.message ?? "Paiement indisponible.",
                                );
                              window.location.assign(d.url);
                            } catch (e) {
                              setError(
                                e instanceof Error ? e.message : "Erreur",
                              );
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          {t("Régler l’acompte")}
                        </button>
                      )}
                    {data.payments
                      .filter((p) => p.visit_id === v.id)
                      .map((p) => (
                        <p key={p.id}>
                          {t("Acompte :")}
                          {(p.amount / 100).toFixed(2)} {t("€ —")}
                          {p.status}
                        </p>
                      ))}
                    {v.invoice_id && (
                      <a
                        href={`/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/invoice?visitId=${v.id}`}
                      >
                        {t("Télécharger ma facture émise")}
                      </a>
                    )}
                    {["requested", "confirmed"].includes(v.status) && (
                      <details>
                        <summary>{t("Modifier cette intervention")}</summary>
                        <p>
                          {t("Modifications possibles jusqu’à")}{" "}
                          {data.catalog.settings.cancellation_hours}{" "}
                          {t("heures avant le début.")}
                        </p>
                        <HomeActionForm
                          action="reschedule"
                          fixed={{ visitId: v.id }}
                          send={post}
                          label="Demander le report"
                          fields={[
                            {
                              name: "startsAt",
                              label: "Nouveau début",
                              type: "datetime-local",
                              required: true,
                            },
                          ]}
                        />
                        <button
                          disabled={busy}
                          onClick={() =>
                            void send({ action: "cancel", visitId: v.id })
                          }
                        >
                          {t("Annuler l’intervention")}
                        </button>
                      </details>
                    )}
                    {v.status === "completed" &&
                      !data.reviews.some((r) => r.visit_id === v.id) && (
                        <HomeActionForm
                          action="review"
                          fixed={{ visitId: v.id }}
                          send={post}
                          label="Donner mon avis"
                          fields={[
                            {
                              name: "stars",
                              label: "Note sur 5",
                              type: "number",
                              min: 1,
                              max: 5,
                              value: 5,
                            },
                            {
                              name: "body",
                              label: "Votre avis",
                              type: "textarea",
                            },
                          ]}
                        />
                      )}
                  </>
                )}
                {assigned &&
                  v.status === "confirmed" &&
                  v.progress === "scheduled" && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void send({
                          action: "progress",
                          visitId: v.id,
                          progress: "en_route",
                        })
                      }
                    >
                      {t("Je suis en route")}
                    </button>
                  )}
                {assigned &&
                  v.status === "confirmed" &&
                  v.progress === "en_route" && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void send({
                          action: "progress",
                          visitId: v.id,
                          progress: "arrived",
                        })
                      }
                    >
                      {t("Je suis arrivé")}
                    </button>
                  )}
                {assigned &&
                  ["confirmed", "in_progress"].includes(v.status) && (
                    <details>
                      <summary>
                        {t("Compte rendu complémentaire ou incident")}
                      </summary>
                      <HomeActionForm
                        action="incident"
                        fixed={{ visitId: v.id }}
                        send={post}
                        label="Transmettre à l’agence"
                        fields={[
                          {
                            name: "kind",
                            label: "Type de signalement",
                            type: "select",
                            value: "report",
                            options: [
                              { value: "report", label: "Compte rendu" },
                              { value: "incident", label: "Incident" },
                              { value: "concern", label: "Point d’attention" },
                            ],
                          },
                          {
                            name: "body",
                            label: "Description",
                            type: "textarea",
                            required: true,
                          },
                          {
                            name: "visible",
                            label:
                              "Partager le compte rendu avec le client (les incidents restent privés)",
                            type: "checkbox",
                          },
                        ]}
                      />
                    </details>
                  )}
                {data.reports
                  .filter((r) => r.visit_id === v.id)
                  .map((r) => (
                    <p key={r.id}>{r.body}</p>
                  ))}
                <details>
                  <summary>{t("Historique")}</summary>
                  <ul>
                    {data.history
                      .filter((h) => h.visit_id === v.id)
                      .map((h) => (
                        <li key={h.id}>
                          {new Date(h.created_at).toLocaleString("fr-FR")}{" "}
                          {t("—")} {statuses[h.status] ?? h.status} {t("—")}
                          {h.progress}
                        </li>
                      ))}
                  </ul>
                </details>
                {assigned && v.status === "confirmed" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void send({
                        action: "workerStatus",
                        visitId: v.id,
                        status: "in_progress",
                      })
                    }
                  >
                    {t("Commencer l’intervention")}
                  </button>
                )}
                {assigned && v.status === "in_progress" && (
                  <>
                    {data.catalog.settings.capabilities.reports !== false ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const fd = new FormData(e.currentTarget);
                          void send({
                            action: "report",
                            visitId: v.id,
                            report: fd.get("report"),
                            declaredMinutes: Number(fd.get("minutes")),
                          });
                        }}
                      >
                        <label>
                          {t("Compte rendu")}
                          <textarea
                            name="report"
                            required
                            minLength={2}
                            maxLength={5000}
                          />
                        </label>
                        <label>
                          {t("Durée déclarée en minutes")}
                          <input
                            name="minutes"
                            type="number"
                            min="0"
                            max="1440"
                            defaultValue={v.declared_minutes ?? undefined}
                            required
                          />
                        </label>
                        <button disabled={busy}>
                          {t("Enregistrer le compte rendu")}
                        </button>
                      </form>
                    ) : (
                      <HomeActionForm
                        action="duration"
                        fixed={{ visitId: v.id }}
                        send={post}
                        label="Déclarer la durée"
                        fields={[
                          {
                            name: "minutes",
                            label: "Durée réalisée en minutes",
                            type: "number",
                            min: 0,
                            max: 1440,
                            required: true,
                          },
                        ]}
                      />
                    )}
                    {v.declared_minutes !== null && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void send({
                            action: "workerStatus",
                            visitId: v.id,
                            status: "completed",
                          })
                        }
                      >
                        {t("Terminer l’intervention")}
                      </button>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <p>
        <a
          href={`/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/export-me`}
        >
          {t("Exporter les données de mon espace")}
        </a>
      </p>
      {data.support.length > 0 && (
        <section>
          <h2>{t("Mes échanges avec l’équipe")}</h2>
          {data.support.map((c) => (
            <details key={c.id}>
              <summary>
                {c.subject} {t("—")}
                {c.status}
              </summary>
              <p>{c.description}</p>
              {c.resolution && (
                <p>
                  {t("Réponse de l’équipe :")}
                  {c.resolution}
                </p>
              )}
              <ul>
                {data.supportMessages
                  .filter((m) => m.case_id === c.id)
                  .map((m) => (
                    <li key={m.id}>
                      <strong>{m.from_team ? "Équipe" : "Vous"}</strong>
                      <p>{m.body}</p>
                    </li>
                  ))}
              </ul>
              {c.status !== "closed" && (
                <HomeActionForm
                  action="supportReply"
                  fixed={{ caseId: c.id }}
                  send={post}
                  label="Envoyer ma réponse"
                  fields={[
                    {
                      name: "body",
                      label: "Votre message",
                      type: "textarea",
                      required: true,
                      max: 2000,
                    },
                  ]}
                />
              )}
            </details>
          ))}
        </section>
      )}
    </main>
  );
}

export function HomePortalView(props: Parameters<typeof HomePortalContent>[0]) {
  return (
    <HomePreferences>
      <HomePortalContent {...props} />
    </HomePreferences>
  );
}
