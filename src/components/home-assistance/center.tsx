"use client";
import { HomePreferences, useHomeText } from "./preferences";
import { useEffect, useState, type FormEvent } from "react";
import "./home-assistance.css";
import { HomeAdvancedCenter } from "./advanced-center";

type Beneficiary = { id: string; name: string; address: string };
type Worker = {
  id: string;
  profile_id: string;
  skills: string[];
  service_area: string;
};
type Service = {
  id: string;
  name: string;
  hourly_cents: number;
  compliance_required: boolean;
  compliance_verified_at: string | null;
};
type Grant = { id: string; beneficiary_id: string; profile_id: string };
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
  billable_cents: number | null;
  invoice_id: string | null;
  recurrence_id?: string | null;
  report: string;
};
type Person = { id: string; name: string };
type State = {
  customers: Person[];
  team: Person[];
  beneficiaries: Beneficiary[];
  workers: Worker[];
  services: Service[];
  taxRates: { id: string; label: string; rate_bp: number }[];
  grants: Grant[];
  visits: Visit[];
};
type Slot = { workerId: string; startsAt: string; endsAt: string };

function HomeAssistanceContent({ restaurant }: { restaurant: string }) {
  const t = useHomeText();

  const [planningView, setPlanningView] = useState("all");
  const [planningDay, setPlanningDay] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [area, setArea] = useState("overview");
  const [data, setData] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [slots, setSlots] = useState<Slot[]>([]);
  const endpoint = `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance`;
  async function refresh() {
    const response = await fetch(endpoint, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok)
      throw new Error(body.error?.message ?? "Chargement impossible.");
    setData(body);
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, [restaurant]); // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(input: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "Enregistrement impossible.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setBusy(false);
    }
  }
  const workerName = (profile: string) =>
    data?.team.find((p) => p.id === profile)?.name ?? "Intervenant";
  const form =
    (action: string, extract: (fd: FormData) => Record<string, unknown>) =>
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      try {
        void submit({ action, ...extract(new FormData(event.currentTarget)) });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Formulaire invalide.");
      }
    };
  return (
    <main className="home-assistance">
      <header>
        <span className="ha-eyebrow">{t("HOME ASSISTANCE · STUDIO OS")}</span>
        <h2>{t("Accompagner chaque personne.")}</h2>
        <p>
          {t(
            "Bénéficiaires, intervenants, planning et facturation au même endroit.",
          )}
        </p>
        <a href={`/home-assistance/${encodeURIComponent(restaurant)}`}>
          {t("Ouvrir mon espace personnel")}
        </a>
      </header>
      <nav aria-label={t("Rubriques Home Assistance")}>
        {[
          ["overview", "Vue d’ensemble"],
          ["advanced", "Gestion avancée"],
          ["beneficiaries", "Bénéficiaires et proches"],
          ["team", "Intervenants"],
          ["services", "Prestations"],
          ["planning", "Interventions"],
          ["billing", "Facturation"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={area === id}
            onClick={() => setArea(id)}
          >
            {t(String(label))}
          </button>
        ))}
      </nav>
      {area === "overview" && (
        <section>
          <h3>{t("L’activité en un regard")}</h3>
          <div className="ha-metrics">
            {[
              [
                "beneficiaries",
                data?.beneficiaries.length ?? 0,
                "Bénéficiaires",
              ],
              ["team", data?.workers.length ?? 0, "Intervenants"],
              [
                "planning",
                data?.visits.filter(
                  (v) => v.status !== "cancelled" && v.status !== "completed",
                ).length ?? 0,
                "Interventions actives",
              ],
              [
                "billing",
                data?.visits.filter(
                  (v) =>
                    v.status === "completed" && v.validated_minutes === null,
                ).length ?? 0,
                "Durées à valider",
              ],
            ].map(([id, count, label]) => (
              <button key={id} onClick={() => setArea(String(id))}>
                <b>{count}</b> {t(String(label))}
              </button>
            ))}
          </div>
          <p>
            {t(
              "Les indicateurs portent sur les dossiers chargés (200 au maximum par liste).",
            )}
          </p>
          <p>
            <a
              href={`/dashboard?restaurant=${encodeURIComponent(restaurant)}&module=finance`}
            >
              {t("Finances et rapports")}
            </a>
          </p>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      <section hidden={area !== "beneficiaries"}>
        <h3>{t("Ajouter un bénéficiaire")}</h3>
        <p>{t("Créez d’abord sa fiche dans Clients.")}</p>
        <form
          onSubmit={form("beneficiary", (fd) => ({
            customerId: fd.get("customerId"),
            name: fd.get("name"),
            address: fd.get("address"),
          }))}
        >
          <select
            name="customerId"
            aria-label={t("Client responsable")}
            required
          >
            <option value="">{t("Client responsable")}</option>
            {data?.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>{" "}
          <input
            name="name"
            aria-label={t("Nom du bénéficiaire")}
            placeholder={t("Nom")}
            required
          />{" "}
          <input
            name="address"
            aria-label={t("Adresse du domicile")}
            placeholder={t("Adresse")}
            required
          />{" "}
          <button disabled={busy}>{t("Ajouter")}</button>
        </form>
        <ul>
          {data?.beneficiaries.map((b) => (
            <li key={b.id}>
              {b.name} {t("—")}
              {b.address} <small>{t("dossier bénéficiaire")}</small>
            </li>
          ))}
        </ul>
      </section>
      <section hidden={area !== "services"}>
        <h3>{t("Prestations et tarifs")}</h3>
        <form
          onSubmit={form("service", (fd) => ({
            name: fd.get("name"),
            hourlyCents: Math.round(Number(fd.get("price")) * 100),
            minimumMinutes: Number(fd.get("minimum")),
            travelCents: Math.round(Number(fd.get("travel")) * 100),
            requiredSkills: String(fd.get("skills") ?? "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            complianceRequired: fd.get("regulated") === "on",
          }))}
        >
          <input
            name="name"
            aria-label={t("Nom de la prestation")}
            placeholder={t("Prestation")}
            required
          />
          <input
            name="price"
            aria-label={t("Tarif horaire en euros")}
            type="number"
            min="0"
            step="0.01"
            required
          />
          <input
            name="minimum"
            aria-label={t("Durée minimale en minutes")}
            type="number"
            min="15"
            max="1440"
            defaultValue="60"
            required
          />
          <input
            name="travel"
            aria-label={t("Déplacement en euros")}
            type="number"
            min="0"
            step="0.01"
            defaultValue="0"
            required
          />
          <input
            name="skills"
            aria-label={t("Compétences requises")}
            placeholder={t("Compétences requises, séparées par des virgules")}
          />
          <label>
            <input name="regulated" type="checkbox" />{" "}
            {t("Vérification réglementaire nécessaire")}
          </label>
          <button disabled={busy}>{t("Créer")}</button>
        </form>
        <ul>
          {data?.services.map((s) => (
            <li key={s.id}>
              {s.name} {t("—")}
              {(s.hourly_cents / 100).toFixed(2)} {t("€/h")}{" "}
              {s.compliance_required && !s.compliance_verified_at && (
                <form
                  onSubmit={form("verifyService", (fd) => ({
                    serviceId: s.id,
                    evidence: fd.get("evidence"),
                  }))}
                >
                  <input
                    name="evidence"
                    aria-label={t("Justificatif de conformité")}
                    placeholder={t("Référence et justification de conformité")}
                    minLength={10}
                    required
                  />
                  <button disabled={busy}>{t("Valider la conformité")}</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section hidden={area !== "team"}>
        <h3>{t("Disponibilités et absences")}</h3>
        <form
          onSubmit={form("availability", (fd) => ({
            workerId: fd.get("workerId"),
            startsAt: new Date(String(fd.get("startsAt"))).toISOString(),
            endsAt: new Date(String(fd.get("endsAt"))).toISOString(),
            available: fd.get("available") === "yes",
          }))}
        >
          <select
            name="workerId"
            aria-label={t("Intervenant pour le créneau")}
            required
          >
            <option value="">{t("Intervenant")}</option>
            {data?.workers.map((w) => (
              <option key={w.id} value={w.id}>
                {workerName(w.profile_id)}
              </option>
            ))}
          </select>
          <input
            name="startsAt"
            aria-label={t("Début de disponibilité")}
            type="datetime-local"
            required
          />
          <input
            name="endsAt"
            aria-label={t("Fin de disponibilité")}
            type="datetime-local"
            required
          />
          <select name="available" aria-label={t("Type de créneau")}>
            <option value="yes">{t("Disponible")}</option>
            <option value="no">{t("Indisponible")}</option>
          </select>
          <button disabled={busy}>{t("Enregistrer")}</button>
        </form>
      </section>
      <section hidden={area !== "beneficiaries"}>
        <h3>{t("Proches autorisés")}</h3>
        <form
          onSubmit={form("grant", (fd) => ({
            beneficiaryId: fd.get("beneficiaryId"),
            profileId: fd.get("profileId"),
          }))}
        >
          <select
            name="beneficiaryId"
            aria-label={t("Bénéficiaire du proche")}
            required
          >
            <option value="">{t("Bénéficiaire")}</option>
            {data?.beneficiaries.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <input
            name="profileId"
            aria-label={t("Identifiant du compte proche")}
            placeholder={t("Identifiant du compte proche")}
            required
          />{" "}
          <button disabled={busy}>{t("Autoriser")}</button>
        </form>
        <ul>
          {data?.grants.map((g) => (
            <li key={g.id}>
              {data.beneficiaries.find((b) => b.id === g.beneficiary_id)
                ?.name ?? "Bénéficiaire"}{" "}
              {t("—")}
              {g.profile_id}{" "}
              <button
                disabled={busy}
                onClick={() => void submit({ action: "revoke", grantId: g.id })}
              >
                {t("Révoquer")}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section hidden={area !== "team"}>
        <h3>{t("Intervenants")}</h3>
        <form
          onSubmit={form("worker", (fd) => ({
            profileId: fd.get("profileId"),
            skills: String(fd.get("skills") ?? "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            serviceArea: fd.get("serviceArea"),
          }))}
        >
          <select
            name="profileId"
            aria-label={t("Membre de l’équipe")}
            required
          >
            <option value="">{t("Membre de l’équipe")}</option>
            {data?.team.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>{" "}
          <input
            name="skills"
            aria-label={t("Compétences séparées par des virgules")}
            placeholder={t("Compétences")}
          />{" "}
          <input
            name="serviceArea"
            aria-label={t("Zone desservie")}
            placeholder={t("Zone")}
          />{" "}
          <button disabled={busy}>{t("Ajouter")}</button>
        </form>
        <ul>
          {data?.workers.map((w) => (
            <li key={w.id}>
              {workerName(w.profile_id)} {t("—")}
              {w.skills.join(", ")} {t("—")} {w.service_area}
            </li>
          ))}
        </ul>
      </section>
      <section hidden={area !== "planning"}>
        <h3>{t("Planifier une intervention")}</h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            const fd = new FormData(e.currentTarget);
            try {
              const response = await fetch(
                `${endpoint}?serviceId=${encodeURIComponent(String(fd.get("serviceId")))}&day=${encodeURIComponent(String(fd.get("day")))}`,
                { cache: "no-store" },
              );
              const body = await response.json();
              if (!response.ok)
                throw new Error(body.error?.message ?? "Recherche impossible.");
              setSlots(body);
            } catch (e) {
              setError(e instanceof Error ? e.message : "Erreur inconnue.");
            }
          }}
        >
          <select
            name="serviceId"
            aria-label={t("Prestation recherchée")}
            required
          >
            <option value="">{t("Prestation")}</option>
            {data?.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <input
            name="day"
            type="date"
            aria-label={t("Date recherchée")}
            required
          />
          <button>{t("Voir les créneaux")}</button>
        </form>
        {slots.length > 0 && (
          <ul>
            {slots.map((slot) => (
              <li key={`${slot.workerId}-${slot.startsAt}`}>
                {new Date(slot.startsAt).toLocaleString("fr-FR")} {t("—")}{" "}
                {workerName(
                  data?.workers.find((w) => w.id === slot.workerId)
                    ?.profile_id ?? "",
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          onSubmit={form("visit", (fd) => ({
            beneficiaryId: fd.get("beneficiaryId"),
            workerId: fd.get("workerId") || null,
            serviceId: fd.get("serviceId"),
            startsAt: new Date(String(fd.get("startsAt"))).toISOString(),
            endsAt: new Date(String(fd.get("endsAt"))).toISOString(),
            frequency: fd.get("frequency"),
            occurrences: Number(fd.get("occurrences")),
          }))}
        >
          <select name="beneficiaryId" aria-label={t("Bénéficiaire")} required>
            <option value="">{t("Bénéficiaire")}</option>
            {data?.beneficiaries.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select name="workerId" aria-label={t("Intervenant")}>
            <option value="">{t("À affecter")}</option>
            {data?.workers.map((w) => (
              <option key={w.id} value={w.id}>
                {workerName(w.profile_id)}
              </option>
            ))}
          </select>
          <select name="serviceId" aria-label={t("Prestation")} required>
            <option value="">{t("Prestation")}</option>
            {data?.services
              .filter((s) => !s.compliance_required || s.compliance_verified_at)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
          <input
            name="startsAt"
            type="datetime-local"
            aria-label={t("Début")}
            required
          />
          <input
            name="endsAt"
            type="datetime-local"
            aria-label={t("Fin")}
            required
          />
          <select name="frequency" aria-label={t("Récurrence")}>
            <option value="once">{t("Une fois")}</option>
            <option value="daily">{t("Chaque jour")}</option>
            <option value="weekly">{t("Chaque semaine")}</option>
          </select>
          <input
            name="occurrences"
            type="number"
            min="1"
            max="52"
            defaultValue="1"
            aria-label={t("Nombre de visites")}
            required
          />{" "}
          <button disabled={busy}>{t("Planifier")}</button>
        </form>
        <label>
          Vue du planning
          <select
            value={planningView}
            onChange={(e) => setPlanningView(e.target.value)}
          >
            <option value="all">Toutes les dates</option>
            <option value="day">Jour</option>
            <option value="week">Semaine</option>
          </select>
        </label>
        <label>
          À partir du
          <input
            type="date"
            value={planningDay}
            onChange={(e) => setPlanningDay(e.target.value)}
          />
        </label>
        <ul>
          {data?.visits
            .filter(
              (v) =>
                planningView === "all" ||
                (Date.parse(v.starts_at) >= Date.parse(planningDay) &&
                  Date.parse(v.starts_at) <
                    Date.parse(planningDay) +
                      (planningView === "day" ? 1 : 7) * 86400000),
            )
            .map((v) => (
              <li key={v.id}>
                {v.recurrence_id &&
                  ["requested", "confirmed"].includes(v.status) && (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        try {
                          const r = await fetch(endpoint + "/operations", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "cancelSeries",
                              recurrenceId: v.recurrence_id,
                            }),
                          });
                          const d = await r.json();
                          if (!r.ok)
                            throw new Error(
                              d.error?.message ?? "Annulation impossible.",
                            );
                          await refresh();
                        } catch (e) {
                          setError(e instanceof Error ? e.message : "Erreur");
                        }
                      }}
                    >
                      Annuler les prochaines visites de cette série
                    </button>
                  )}
                <strong>{v.service_name}</strong> {t("—")}{" "}
                {new Date(v.starts_at).toLocaleString("fr-FR")} {t("—")}{" "}
                {{
                  requested: "À confirmer",
                  confirmed: "Confirmée",
                  in_progress: "En cours",
                  completed: "Terminée",
                  cancelled: "Annulée",
                }[v.status] ?? v.status}{" "}
                {t("—")}{" "}
                {data.beneficiaries.find((b) => b.id === v.beneficiary_id)
                  ?.name ?? "Bénéficiaire"}
                {["requested", "confirmed"].includes(v.status) && (
                  <form
                    onSubmit={form("assign", (fd) => ({
                      visitId: v.id,
                      workerId: fd.get("workerId"),
                    }))}
                  >
                    <select
                      name="workerId"
                      aria-label={t("Affecter un intervenant")}
                      required
                    >
                      <option value="">{t("Intervenant")}</option>
                      {data.workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {workerName(w.profile_id)}
                        </option>
                      ))}
                    </select>
                    <button disabled={busy}>{t("Affecter")}</button>
                  </form>
                )}
                {(v.status === "requested" || v.status === "confirmed") && (
                  <form
                    onSubmit={form("reschedule", (fd) => ({
                      visitId: v.id,
                      startsAt: new Date(
                        String(fd.get("startsAt")),
                      ).toISOString(),
                      endsAt: new Date(String(fd.get("endsAt"))).toISOString(),
                    }))}
                  >
                    <input
                      name="startsAt"
                      type="datetime-local"
                      aria-label={t("Nouveau début")}
                      required
                    />
                    <input
                      name="endsAt"
                      type="datetime-local"
                      aria-label={t("Nouvelle fin")}
                      required
                    />
                    <button disabled={busy}>{t("Reporter")}</button>
                  </form>
                )}
                {(v.status === "requested" || v.status === "confirmed") && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        action: "status",
                        visitId: v.id,
                        status: "cancelled",
                      })
                    }
                  >
                    {t("Annuler")}
                  </button>
                )}
                {v.status === "requested" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        action: "status",
                        visitId: v.id,
                        status: "confirmed",
                      })
                    }
                  >
                    {t("Confirmer")}
                  </button>
                )}
                {v.status === "confirmed" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        action: "status",
                        visitId: v.id,
                        status: "in_progress",
                      })
                    }
                  >
                    {t("Commencer")}
                  </button>
                )}
                {v.status === "in_progress" && (
                  <form
                    onSubmit={form("report", (fd) => ({
                      visitId: v.id,
                      report: fd.get("report"),
                      declaredMinutes: Number(fd.get("minutes")),
                    }))}
                  >
                    <input
                      name="report"
                      aria-label={t("Compte rendu")}
                      placeholder={t("Compte rendu")}
                      required
                    />
                    <input
                      name="minutes"
                      type="number"
                      min="0"
                      max="1440"
                      aria-label={t("Durée déclarée en minutes")}
                      required
                    />
                    <button disabled={busy}>
                      {t("Enregistrer le rapport")}
                    </button>
                  </form>
                )}
                {v.status === "in_progress" && v.declared_minutes !== null && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        action: "status",
                        visitId: v.id,
                        status: "completed",
                      })
                    }
                  >
                    {t("Terminer")}
                  </button>
                )}
                {v.status === "completed" && v.validated_minutes === null && (
                  <form
                    onSubmit={form("validate", (fd) => ({
                      visitId: v.id,
                      validatedMinutes: Number(fd.get("minutes")),
                    }))}
                  >
                    <input
                      name="minutes"
                      type="number"
                      min="0"
                      max="1440"
                      defaultValue={v.declared_minutes ?? 0}
                      aria-label={t("Durée validée")}
                      required
                    />
                    <button disabled={busy}>{t("Valider la durée")}</button>
                  </form>
                )}
                {v.status === "completed" && v.validated_minutes !== null && (
                  <span>
                    {" "}
                    {t("— Durée validée :")}
                    {v.validated_minutes} {t("min —")}{" "}
                    {(Number(v.billable_cents ?? 0) / 100).toFixed(2)} {t("€")}{" "}
                    {v.invoice_id ? (
                      `— Brouillon de facture ${v.invoice_id}`
                    ) : (
                      <form
                        onSubmit={form("invoice", (fd) => ({
                          visitId: v.id,
                          rateId: fd.get("rateId") || null,
                        }))}
                      >
                        <select name="rateId" aria-label={t("Taux de TVA")}>
                          <option value="">{t("Franchise de TVA")}</option>
                          {data.taxRates.map((rate) => (
                            <option key={rate.id} value={rate.id}>
                              {rate.label} {t("(")}
                              {rate.rate_bp / 100} {t("%)")}
                            </option>
                          ))}
                        </select>
                        <button disabled={busy}>
                          {t("Créer le brouillon de facture")}
                        </button>
                      </form>
                    )}
                  </span>
                )}
              </li>
            ))}
        </ul>
      </section>
      <section hidden={area !== "billing"}>
        <h3>{t("Facturation mensuelle")}</h3>
        <p>
          {t(
            "Regroupe les visites terminées et validées du mois dans une facture par client (100 lignes au maximum par facture). Vérifiez-les dans Factures clients avant émission.",
          )}
        </p>
        <form
          onSubmit={form("invoiceMonth", (fd) => ({
            month: fd.get("month"),
            rateId: fd.get("rateId") || null,
          }))}
        >
          <input
            name="month"
            type="month"
            aria-label={t("Mois à facturer")}
            required
          />
          <select name="rateId" aria-label={t("Taux de TVA du mois")}>
            <option value="">{t("Franchise de TVA")}</option>
            {data?.taxRates.map((rate) => (
              <option key={rate.id} value={rate.id}>
                {rate.label} {t("(")}
                {rate.rate_bp / 100} {t("%)")}
              </option>
            ))}
          </select>
          <button disabled={busy}>{t("Préparer les brouillons")}</button>
        </form>
      </section>
      {area === "advanced" && <HomeAdvancedCenter restaurant={restaurant} />}
    </main>
  );
}

export function HomeAssistanceCenter(
  props: Parameters<typeof HomeAssistanceContent>[0],
) {
  return (
    <HomePreferences>
      <HomeAssistanceContent {...props} />
    </HomePreferences>
  );
}
