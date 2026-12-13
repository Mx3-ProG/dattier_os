import { announcementVisible } from "@/infrastructure/maintenance/policy";
import { currentMaintenance } from "@/infrastructure/maintenance/state";
import "./maintenance-banner.css";

const when = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Paris",
  }).format(new Date(iso));

/** Bandeau de l'espace professionnel : maintenance annoncée, lecture seule, ou accès Super Admin pendant une fermeture. */
export async function MaintenanceBanner() {
  const state = await currentMaintenance().catch(() => null);
  if (!state) return null;
  let tone: "info" | "warning" | "closed";
  let text: string;
  if (state.mode === "closed") {
    tone = "closed";
    text = state.message || "Site fermé au public pour maintenance.";
  } else if (state.mode === "read_only") {
    tone = "warning";
    text = state.message || "Maintenance en cours : vous pouvez consulter, mais les modifications sont suspendues quelques minutes.";
  } else if (announcementVisible(state)) {
    tone = "info";
    text = state.plannedAt ? `${state.announcement} · ${when(state.plannedAt)}` : state.announcement!;
  } else return null;
  return (
    <div className={`maintenance-banner maintenance-banner--${tone}`} role="status">
      {text}
    </div>
  );
}
