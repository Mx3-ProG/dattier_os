"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRef } from "react";
import {
  industries,
  industryLabels,
  trades,
  type Industry,
} from "@/features/onboarding/catalog";
import Link from "next/link";
import { Ban, ExternalLink, Gift, RefreshCw, RotateCcw } from "lucide-react";
import type {
  AdminDirectory as Directory,
  DirectoryOrganization,
  DirectoryRestaurant,
  GrantableModule,
} from "@/features/admin/console";

type ModuleState = {
  active: boolean;
  source: "admin" | "paid" | "plan" | "legacy" | "free" | null;
};

function moduleState(
  m: GrantableModule,
  r: DirectoryRestaurant,
  plan: number,
): ModuleState {
  const installed = r.installed.includes(m.id);
  if (m.kind === "plan")
    return {
      active: plan >= 39 && installed,
      source: plan >= 39 ? "plan" : null,
    };
  if (m.kind === "monthly") {
    if (r.subscriptions.includes(m.id))
      return { active: installed, source: "paid" };
    const grant = r.grants.find((g) => g.id === m.id);
    if (grant)
      return {
        active: installed,
        source: grant.source === "admin" ? "admin" : "legacy",
      };
    return { active: false, source: null };
  }
  const license = r.licenses.find(
    (l) => l.id === m.id && l.status === "active",
  );
  if (!license) return { active: false, source: null };
  return {
    active: installed,
    source:
      license.source === "admin"
        ? "admin"
        : license.source === "purchase"
          ? "paid"
          : "free",
  };
}

const sourceLabel: Record<NonNullable<ModuleState["source"]>, string> = {
  admin: "offert",
  paid: "payé",
  plan: "inclus",
  legacy: "historique",
  free: "gratuit",
};

const actionLabel: Record<string, string> = {
  rename: "Organisation renommée",
  provision: "Établissement créé",
  access_until: "Accès gratuit jusqu’au",
  request_payment: "Paiement demandé",
  site_open: "Établissement déverrouillé",
  site_closed: "Établissement verrouillé",
  disconnect: "Sessions révoquées",
  addon_granted: "Module accordé",
  addon_withdrawn: "Module retiré",
  plan_offered: "Plan offert",
  plan_withdrawn: "Plan retiré",
  profile_active: "Compte réactivé",
  profile_suspended: "Compte suspendu",
  organization_active: "Organisation rétablie",
  organization_suspended: "Organisation suspendue",
};

export function AdminDirectoryPanel() {
  const [data, setData] = useState<Directory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, select] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/platform/admin?view=directory");
      const json = await res.json();
      if (!res.ok)
        throw new Error(json.error?.message || `Erreur HTTP ${res.status}`);
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Annuaire indisponible.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(key: string, payload: Record<string, unknown>) {
    setBusy(key);
    setNotice(null);
    try {
      const res = await fetch("/api/platform/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Action impossible.");
      setNotice(json.message || "Opération réussie.");
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Action impossible.");
    } finally {
      setBusy(null);
    }
  }

  const owners = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const a of data?.accounts ?? [])
      for (const o of a.organizations)
        map.set(o.id, [
          ...(map.get(o.id) ?? []),
          `${a.email ?? a.name} (${o.role})`,
        ]);
    return map;
  }, [data]);

  const organizations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!data) return [];
    if (!q) return data.organizations;
    return data.organizations.filter(
      (o) =>
        o.name.toLowerCase().includes(q) ||
        (owners.get(o.id) ?? []).some((e) => e.toLowerCase().includes(q)) ||
        o.restaurants.some((r) => r.name.toLowerCase().includes(q)),
    );
  }, [data, owners, search]);

  if (error && !data)
    return (
      <div className="admin-section">
        <p role="alert">{error}</p>
        <button className="btn-admin btn-admin-sm" onClick={() => void load()}>
          Réessayer
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="admin-section">
        <p role="status">
          Chargement des comptes, organisations et établissements…
        </p>
      </div>
    );

  const { migrations } = data;
  const account = data.accounts.find((a) => a.id === selected);
  const related = data.organizations.filter(
    (o) =>
      account &&
      (account.organizations.some((m) => m.id === o.id) ||
        o.restaurants.some((r) =>
          account.restaurants.some((m) => m.id === r.id),
        )),
  );

  return (
    <div style={{ display: "grid", gap: "20px" }}>
      <div className="admin-section">
        <div className="admin-section-head">
          <h2>État de la base (migrations)</h2>
          <span
            className={`admin-status-pill ${migrations.missing.length ? "status-incident" : "status-ok"}`}
          >
            {migrations.missing.length
              ? `${migrations.missing.length} manquante(s)`
              : "À jour"}
          </span>
        </div>
        <p style={{ fontSize: "13px", color: "#64748b", margin: 0 }}>
          {migrations.applied.length} version(s) appliquée(s), la plus récente :{" "}
          {migrations.applied[migrations.applied.length - 1] ?? "aucune"}.
          {migrations.unknown.length > 0 &&
            ` Versions inconnues de ce code : ${migrations.unknown.join(", ")}.`}
        </p>
        {migrations.missing.length > 0 && (
          <ul
            style={{ fontSize: "13px", margin: "8px 0 0", paddingLeft: "18px" }}
          >
            {migrations.missing.map((m) => (
              <li key={m.version}>
                {m.version} — {m.file}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="admin-section">
        <div className="admin-toolbar">
          <input
            type="text"
            className="admin-search-input"
            placeholder="Rechercher une organisation, un e-mail, un établissement…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            className="btn-admin btn-admin-sm"
            onClick={() => void load()}
            disabled={!!busy}
          >
            <RefreshCw size={14} /> Actualiser
          </button>
        </div>
        <form
          className="admin-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            const email = new FormData(event.currentTarget).get("email");
            if (
              window.confirm(
                `Envoyer le lien de connexion Studio OS à ${email} ?`,
              )
            )
              void act("invite", { type: "invite", email });
          }}
        >
          <input
            className="admin-search-input"
            type="email"
            name="email"
            required
            maxLength={254}
            aria-label="Adresse d’invitation"
            placeholder="Adresse e-mail"
          />
          <button className="btn-admin btn-admin-sm" disabled={!!busy}>
            Inviter à se connecter
          </button>
        </form>
        <p>
          Le destinataire demandera son code par e-mail. L’invitation ne donne
          aucun droit sur un établissement.
        </p>
        {notice && (
          <p role="status" style={{ fontSize: "13px", margin: "0 0 12px" }}>
            {notice}
          </p>
        )}
        <div style={{ display: "grid", gap: "16px" }}>
          {organizations.map((o) => (
            <OrganizationCard
              key={o.id}
              organization={o}
              owners={owners.get(o.id) ?? []}
              modules={data.modules}
              busy={busy}
              act={act}
            />
          ))}
          {organizations.length === 0 && (
            <p>Aucune organisation ne correspond.</p>
          )}
        </div>
      </div>

      <div className="admin-section">
        <div className="admin-section-head">
          <h2>Comptes ({data.accounts.length})</h2>
        </div>
        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Statut</th>
                <th>Sessions valides</th>
                <th>Organisations</th>
                <th>Établissements</th>
              </tr>
            </thead>
            <tbody>
              {data.accounts.map((a) => (
                <tr
                  key={a.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setNotice(null);
                    select(a.id);
                    dialog.current?.showModal();
                  }}
                >
                  <td>
                    <button
                      type="button"
                      className="account-open"
                      aria-label={`Gérer le compte de ${a.name}`}
                    >
                      {a.name} ↗
                    </button>
                    <div style={{ fontSize: "12px", color: "#64748b" }}>
                      {a.email}
                    </div>
                    {a.platformAdmin && (
                      <span className="role-chip">Super Admin</span>
                    )}
                  </td>
                  <td>
                    <span
                      className={`admin-status-pill ${a.status === "active" ? "status-ok" : "status-incident"}`}
                    >
                      {a.status === "active" ? "Actif" : "Suspendu"}
                    </span>
                  </td>
                  <td>{a.sessionDates ? a.sessions : "Indisponible"}</td>
                  <td>
                    {a.organizations
                      .map(
                        (o) =>
                          `${orgName(data.organizations, o.id)} · ${o.role}`,
                      )
                      .join(", ") || "—"}
                  </td>
                  <td>
                    {a.restaurants
                      .map(
                        (r) =>
                          `${restaurantName(data.organizations, r.id)} · ${r.role}`,
                      )
                      .join(", ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <dialog
        ref={dialog}
        className="account-dialog"
        aria-label="Gestion du compte"
        onClose={() => select("")}
      >
        <header className="admin-toolbar">
          <strong>
            {account?.name} ·{" "}
            {account?.status === "active" ? "Actif" : "Suspendu"}
          </strong>
          <button
            className="btn-admin btn-admin-sm"
            onClick={() => dialog.current?.close()}
          >
            Fermer
          </button>
        </header>
        {account && (
          <div className="account-content" key={account.id}>
            <div>{account.email}</div>
            {(notice || error) && <p role="status">{error || notice}</p>}
            <div className="admin-toolbar">
              <button
                className="btn-admin btn-admin-sm"
                disabled={!!busy}
                onClick={() => void load()}
              >
                Actualiser
              </button>
              {!account.platformAdmin && (
                <button
                  className="btn-admin btn-admin-sm"
                  disabled={!!busy}
                  onClick={() => {
                    const suspend = account.status === "active";
                    if (
                      confirm(
                        suspend
                          ? "Suspendre l’accès de ce compte ?"
                          : "Réactiver ce compte ?",
                      )
                    )
                      void act(account.id, {
                        type: "accountStatus",
                        profileId: account.id,
                        status: suspend ? "suspended" : "active",
                      });
                  }}
                >
                  {account.status === "active"
                    ? "Suspendre le compte"
                    : "Réactiver le compte"}
                </button>
              )}
            </div>
            <section className="subsystem-card">
              <strong>Sessions valides · {account.sessionDates ? account.sessions : "Suivi indisponible"}</strong>
              {!account.sessionDates ? <p>Sessions temporaires d’une heure. La déconnexion à distance nécessite la migration 224.</p> : !account.sessions && <p>Aucune session active.</p>}
              {account.sessionDates?.map((date, i) => (
                <p key={i}>
                  Session {i + 1} · expire le{" "}
                  {new Date(date).toLocaleString("fr-FR")}
                </p>
              ))}
              {!!account.sessions && !account.platformAdmin && (
                <button
                  className="btn-admin btn-admin-sm"
                  disabled={!!busy}
                  onClick={() => {
                    if (confirm("Fermer toutes les sessions de ce compte ?"))
                      void act(account.id, {
                        type: "disconnect",
                        profileId: account.id,
                      });
                  }}
                >
                  Tout déconnecter
                </button>
              )}
            </section>
            <strong>Organisations et établissements</strong>
            {!related.length && <p>Ce compte n’a encore aucun espace.</p>}
            {account.status === "active" && (
              <Provision
                account={account}
                organizations={related}
                busy={!!busy}
                act={act}
              />
            )}
            {related.map((o) => (
              <div key={o.id} className="account-group">
                <span>
                  {account.organizations.find((m) => m.id === o.id)?.role ??
                    "Membre d’un établissement"}
                </span>
                {account.status === "active" &&
                  o.status === "active" &&
                  account.organizations.some(
                    (m) => m.id === o.id && ["ADMIN", "OWNER"].includes(m.role),
                  ) && (
                    <form
                      className="admin-toolbar"
                      key={o.name}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = new FormData(e.currentTarget).get("name");
                        if (
                          name !== o.name &&
                          confirm(
                            `Renommer « ${o.name} » en « ${name} » pour tous ses membres ?`,
                          )
                        )
                          void act(o.id, {
                            type: "rename",
                            profileId: account.id,
                            organizationId: o.id,
                            name,
                          });
                      }}
                    >
                      <input
                        className="admin-search-input"
                        aria-label="Nom de l’organisation"
                        name="name"
                        required
                        minLength={2}
                        maxLength={150}
                        defaultValue={o.name}
                      />
                      <button
                        className="btn-admin btn-admin-sm"
                        disabled={!!busy}
                      >
                        Renommer
                      </button>
                    </form>
                  )}
                <OrganizationCard
                  organization={o}
                  owners={owners.get(o.id) ?? []}
                  modules={data.modules}
                  busy={busy}
                  act={act}
                />
              </div>
            ))}
          </div>
        )}
      </dialog>

      <div className="admin-section">
        <div className="admin-section-head">
          <h2>Journal des gestes Super Admin</h2>
        </div>
        {data.journal.length === 0 ? (
          <p style={{ fontSize: "13px", color: "#64748b" }}>
            Aucun geste enregistré.
          </p>
        ) : (
          <div className="logs-feed">
            {data.journal.map((j, i) => (
              <div className="log-entry" key={`${j.created_at}-${i}`}>
                <span className="log-time">
                  {new Date(j.created_at).toLocaleString("fr-FR")}
                </span>
                <span className="log-tag">
                  {actionLabel[j.action] ?? j.action}
                </span>
                <span className="log-msg">
                  {j.target}
                  {j.restaurant_id &&
                    ` · ${restaurantName(data.organizations, j.restaurant_id)}`}
                  {!j.restaurant_id &&
                    j.organization_id &&
                    ` · ${orgName(data.organizations, j.organization_id)}`}
                  {j.actor_name && ` — ${j.actor_name}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function orgName(orgs: DirectoryOrganization[], id: string) {
  return orgs.find((o) => o.id === id)?.name ?? id;
}
function restaurantName(orgs: DirectoryOrganization[], id: string) {
  for (const o of orgs) {
    const r = o.restaurants.find((x) => x.id === id);
    if (r) return r.name;
  }
  return id;
}

function planLabel(o: DirectoryOrganization) {
  if (o.offeredPlan >= 39) return { text: "Studio offert", cls: "status-ok" };
  if (o.paidPlan >= 39) return { text: "Studio payé", cls: "status-ok" };
  if (o.plan >= 39) return { text: "Essai en cours", cls: "status-degraded" };
  return { text: "Sans plan actif", cls: "status-unconfigured" };
}

function OrganizationCard({
  organization: o,
  owners,
  modules,
  busy,
  act,
}: {
  organization: DirectoryOrganization;
  owners: string[];
  modules: GrantableModule[];
  busy: string | null;
  act: (key: string, payload: Record<string, unknown>) => Promise<void>;
}) {
  const [days, setDays] = useState("15");
  const plan = planLabel(o);
  const planKey = `plan:${o.id}`;
  const statusKey = `status:${o.id}`;
  const suspended = o.status === "suspended";
  function toggleStatus() {
    const question = suspended
      ? `Rétablir l'accès de « ${o.name} » ?`
      : `Suspendre l'accès de « ${o.name} » ? Ses membres ne pourront plus se connecter à cette organisation et ses sites publics seront hors ligne. Les données sont conservées.`;
    if (!window.confirm(question)) return;
    void act(statusKey, {
      type: "setOrganizationStatus",
      organizationId: o.id,
      status: suspended ? "active" : "suspended",
    });
  }
  return (
    <section className="subsystem-card" aria-label={o.name}>
      <div className="subsystem-top" style={{ flexWrap: "wrap", gap: "8px" }}>
        <div>
          <strong>{o.name}</strong>
          <div style={{ fontSize: "12px", color: "#64748b" }}>
            {owners.join(", ") || "Aucun membre"} · créée le{" "}
            {new Date(o.createdAt).toLocaleDateString("fr-FR")}
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {suspended && (
            <span className="admin-status-pill status-incident">Suspendue</span>
          )}
          <span className={`admin-status-pill ${plan.cls}`}>{plan.text}</span>
          <button
            className="btn-admin btn-admin-sm"
            disabled={busy === statusKey}
            onClick={toggleStatus}
          >
            {suspended ? <RotateCcw size={14} /> : <Ban size={14} />}{" "}
            {suspended ? "Rétablir l'accès" : "Suspendre l'accès"}
          </button>
          <button
            className="btn-admin btn-admin-sm"
            disabled={!!busy || (o.paidPlan > 0 && !o.offeredPlan)}
            onClick={() =>
              void act(planKey, {
                type: "setPlan",
                organizationId: o.id,
                plan: o.offeredPlan >= 39 ? 0 : 39,
              })
            }
          >
            <Gift size={14} />{" "}
            {o.offeredPlan >= 39 ? "Retirer l'offre" : "Offrir Studio"}
          </button>
        </div>
      </div>
      {o.paidPlan > 0 ? (
        <p>
          Abonnement payé. Les commandes d’accès ne modifient aucun prélèvement
          Stripe.
        </p>
      ) : (
        <div>
          <p>
            {o.offeredPlan
              ? "Gratuité sans échéance"
              : o.trialEndsAt
                ? `Échéance du gratuit · ${new Date(o.trialEndsAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (Paris)`
                : "Aucune échéance"}
            {" · "}Pour toute l’organisation, sans carte. Le délai repart
            d’aujourd’hui.
          </p>
          <form
            className="admin-toolbar"
            onSubmit={(event) => {
              event.preventDefault();
              if (
                window.confirm(
                  `Remplacer la gratuité actuelle de ${o.name} par ${days} jours, puis demander le paiement ?`,
                )
              )
                void act(planKey, {
                  type: "accessDays",
                  organizationId: o.id,
                  days: Number(days),
                });
            }}
          >
            <label>
              Jours gratuits{" "}
              <input
                type="number"
                min="1"
                max="36500"
                required
                value={days}
                onChange={(e) => setDays(e.target.value)}
              />
            </label>
            <button
              className="btn-admin btn-admin-sm"
              disabled={!!busy || suspended}
            >
              Fixer le délai
            </button>
            <button
              type="button"
              className="btn-admin btn-admin-sm"
              disabled={!!busy || suspended}
              onClick={() => {
                if (
                  window.confirm(
                    `Arrêter la gratuité de ${o.name} et demander le paiement dans l’espace propriétaire ? L’accès privé sera bloqué jusqu’à activation. Aucun débit automatique.`,
                  )
                )
                  void act(planKey, {
                    type: "accessDays",
                    organizationId: o.id,
                    days: 0,
                  });
              }}
            >
              {o.plan ? "Demander le paiement" : "Relancer le paiement"}
            </button>
          </form>
        </div>
      )}
      {o.restaurants.length === 0 ? (
        <p className="subsystem-msg">
          Aucun établissement : l&apos;inscription n&apos;est pas terminée.
        </p>
      ) : (
        o.restaurants.map((r) => (
          <div
            key={r.id}
            style={{
              borderTop: "1px solid #e2e8f0",
              marginTop: "12px",
              paddingTop: "12px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
                flexWrap: "wrap",
              }}
            >
              <div>
                <strong>{r.name}</strong>{" "}
                <span style={{ fontSize: "12px", color: "#64748b" }}>
                  {r.trade ?? "—"} · {r.members} membre(s)
                </span>
              </div>
              <button
                className="btn-admin btn-admin-sm"
                disabled={!!busy}
                onClick={() => {
                  if (
                    window.confirm(
                      r.closed
                        ? `Lever le verrou sur ${r.name} ? Les conditions de l’organisation restent applicables.`
                        : `Verrouiller ${r.name}, y compris son accès public ?`,
                    )
                  )
                    void act(r.id, {
                      type: "siteAccess",
                      restaurantId: r.id,
                      open: !r.closed,
                    });
                }}
              >
                {r.closed ? "Déverrouiller" : "Verrouiller"}
              </button>
              {!r.closed && (
                <Link
                  href={`/commerce/${encodeURIComponent(r.id)}`}
                  className="btn-admin btn-admin-sm btn-admin-primary"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  Prendre la main <ExternalLink size={12} />
                </Link>
              )}
            </div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "6px",
                marginTop: "10px",
              }}
            >
              {modules.map((m) => {
                const state = moduleState(m, r, o.plan);
                const key = `addon:${r.id}:${m.id}`;
                // Un module payé, historique ou gratuit ne se retire pas d'ici : seul un cadeau admin est réversible.
                const locked =
                  state.active &&
                  state.source !== "admin" &&
                  state.source !== "plan";
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`admin-status-pill ${state.active ? "status-ok" : "status-unconfigured"}`}
                    style={{
                      cursor: locked ? "default" : "pointer",
                      border: "none",
                    }}
                    disabled={busy === key || locked}
                    aria-pressed={state.active}
                    title={
                      locked
                        ? `Actif (${sourceLabel[state.source!]}) — non retirable ici`
                        : state.active
                          ? "Cliquer pour retirer"
                          : "Cliquer pour accorder sans paiement"
                    }
                    onClick={() =>
                      void act(key, {
                        type: "grantAddon",
                        restaurantId: r.id,
                        addon: m.id,
                        granted: !state.active,
                      })
                    }
                  >
                    {state.active ? "✓ " : "+ "}
                    {m.name}
                    {state.source && state.active
                      ? ` · ${sourceLabel[state.source]}`
                      : ""}
                  </button>
                );
              })}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

function Provision({
  account,
  organizations,
  busy,
  act,
}: {
  account: Directory["accounts"][number];
  organizations: DirectoryOrganization[];
  busy: boolean;
  act: (key: string, payload: Record<string, unknown>) => Promise<void>;
}) {
  const available = organizations.filter(
    (o) =>
      o.status === "active" &&
      account.organizations.some(
        (m) => m.id === o.id && ["OWNER", "ADMIN"].includes(m.role),
      ),
  );
  const [org, setOrg] = useState(available[0]?.id ?? "");
  const [industry, setIndustry] = useState<Industry>("restaurant");
  const [trade, setTrade] = useState(trades.restaurant[0]);
  return (
    <details className="subsystem-card">
      <summary>Créer un établissement</summary>
      <form
        className="account-create"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (
            !confirm(
              `Créer « ${f.get("site")} » pour ${account.email || account.name} ? Ce compte sera propriétaire de l’établissement.`,
            )
          )
            return;
          void act(account.id, {
            type: "provision",
            profileId: account.id,
            name: f.get("site"),
            organization: org
              ? { kind: "existing", id: org }
              : { kind: "new", name: f.get("org") },
            activity: { industry, trade, tradeDetail: f.get("detail") || "" },
          });
        }}
      >
        <label>
          Organisation
          <select value={org} onChange={(e) => setOrg(e.target.value)}>
            {available.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
            <option value="">Nouvelle organisation</option>
          </select>
        </label>
        {!org && (
          <label>
            Nom de l’organisation
            <input required name="org" minLength={2} maxLength={150} />
          </label>
        )}
        <label>
          Nom de l’établissement
          <input required name="site" minLength={2} maxLength={150} />
        </label>
        <label>
          Secteur
          <select
            value={industry}
            onChange={(e) => {
              const next = e.target.value as Industry;
              setIndustry(next);
              setTrade(trades[next][0]);
            }}
          >
            {industries.map((i) => (
              <option key={i} value={i}>
                {industryLabels[i]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Métier
          <select value={trade} onChange={(e) => setTrade(e.target.value)}>
            {trades[industry].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        {trade.startsWith("Autre") && (
          <label>
            Précisez le métier
            <input name="detail" required maxLength={300} />
          </label>
        )}
        <button disabled={busy} className="btn-admin btn-admin-primary">
          {busy ? "En cours…" : "Créer pour ce compte"}
        </button>
      </form>
    </details>
  );
}
