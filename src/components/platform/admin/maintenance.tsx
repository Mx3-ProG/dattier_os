"use client";

import { useEffect, useState } from "react";
import { Wrench } from "lucide-react";
import type { MaintenanceMode, MaintenanceState } from "@/infrastructure/maintenance/policy";
import "./admin.css";
import "./maintenance.css";

type Payload = { stored: MaintenanceState; override: MaintenanceState | null };

const MODES: { value: MaintenanceMode; label: string; help: string }[] = [
  { value: "open", label: "Ouvert", help: "Fonctionnement normal." },
  { value: "read_only", label: "Lecture seule", help: "Tout reste visible, les modifications sont refusées." },
  { value: "closed", label: "Fermé", help: "Page de maintenance pour tous, sauf vous." },
];

/** datetime-local (heure de l'appareil) ↔ ISO. */
const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function MaintenancePanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [mode, setMode] = useState<MaintenanceMode>("open");
  const [message, setMessage] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [planned, setPlanned] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = (payload: Payload) => {
    setData(payload);
    setMode(payload.stored.mode);
    setMessage(payload.stored.message ?? "");
    setAnnouncement(payload.stored.announcement ?? "");
    setPlanned(toLocal(payload.stored.plannedAt));
  };

  useEffect(() => {
    fetch("/api/platform/admin/maintenance", { cache: "no-store" })
      .then(async (r) => (r.ok ? apply(await r.json()) : setNotice({ ok: false, text: (await r.json()).error ?? "Lecture impossible." })))
      .catch(() => setNotice({ ok: false, text: "Lecture impossible." }));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (mode === "closed" && data?.stored.mode !== "closed" && !window.confirm("Fermer le site à tous les visiteurs et à tous les clients ?"))
      return;
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/platform/admin/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          message: message.trim() || null,
          announcement: announcement.trim() || null,
          plannedAt: planned ? new Date(planned).toISOString() : null,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Enregistrement impossible.");
      apply(body);
      setNotice({ ok: true, text: "Enregistré. Toutes les instances l'appliquent sous 5 secondes." });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Enregistrement impossible." });
    } finally {
      setSaving(false);
    }
  }

  const current = data?.override ?? data?.stored;
  return (
    <section className="admin-section maintenance-panel" aria-label="Mode maintenance">
      <div className="admin-section-head">
        <h2>
          <Wrench size={20} />
          Mode maintenance
        </h2>
        {current && (
          <span className={`maintenance-state maintenance-state--${current.mode}`}>
            {MODES.find((m) => m.value === current.mode)?.label}
          </span>
        )}
      </div>

      {data?.override && (
        <p className="maintenance-alert">
          La variable MAINTENANCE_MODE impose « {MODES.find((m) => m.value === data.override!.mode)?.label} » sur ce
          déploiement : ce réglage-ci ne s&apos;appliquera qu&apos;une fois la variable retirée.
        </p>
      )}

      <form className="maintenance-form" onSubmit={save}>
        <fieldset className="maintenance-modes" disabled={!data || saving}>
          <legend>État du site</legend>
          {MODES.map((m) => (
            <label key={m.value} className={mode === m.value ? "is-selected" : undefined}>
              <input type="radio" name="maintenance-mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} />
              <span>
                <strong>{m.label}</strong>
                <small>{m.help}</small>
              </span>
            </label>
          ))}
        </fieldset>

        <label className="maintenance-field">
          <span>Message affiché pendant la maintenance</span>
          <textarea
            rows={2}
            maxLength={500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Nous effectuons une opération de maintenance. Le service revient dans quelques minutes."
            disabled={!data || saving}
          />
        </label>

        <div className="maintenance-row">
          <label className="maintenance-field">
            <span>Annonce à l&apos;avance (bandeau de l&apos;espace pro)</span>
            <input
              type="text"
              maxLength={300}
              value={announcement}
              onChange={(e) => setAnnouncement(e.target.value)}
              placeholder="Maintenance prévue, le service sera coupé 30 minutes"
              disabled={!data || saving}
            />
          </label>
          <label className="maintenance-field">
            <span>Date prévue</span>
            <input type="datetime-local" value={planned} onChange={(e) => setPlanned(e.target.value)} disabled={!data || saving} />
          </label>
        </div>

        <div className="maintenance-actions">
          <button type="submit" disabled={!data || saving}>
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
          {data?.stored.updatedAt && data.stored.updatedBy && (
            <small>
              Modifié le {new Date(data.stored.updatedAt).toLocaleString("fr-FR")}
              {` par ${data.stored.updatedBy}`}
            </small>
          )}
        </div>
        {notice && <p className={notice.ok ? "maintenance-ok" : "maintenance-alert"}>{notice.text}</p>}
      </form>
      <small className="maintenance-note">
        La console, la connexion et la santé restent accessibles dans tous les modes. Ouvrir cette page vous donne un
        laissez-passer de 12 h pour naviguer sur le site fermé.
      </small>
    </section>
  );
}
