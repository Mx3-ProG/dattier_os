"use client";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import interfaceTranslations from "./messages/interface.json";
import fr from "./messages/fr.json";
import en from "./messages/en.json";
import es from "./messages/es.json";
import de from "./messages/de.json";
import sv from "./messages/sv.json";
const locales = { fr, en, es, de, sv };
type Locale = keyof typeof locales;
function leaves(value: unknown, prefix = ""): Record<string, string> {
  if (typeof value === "string") return { [prefix]: value };
  if (!value || typeof value !== "object") return {};
  return Object.assign(
    {},
    ...Object.entries(value).map(([k, v]) => leaves(v, prefix + "." + k)),
  );
}
const french = leaves(fr),
  lookups = Object.fromEntries(
    Object.entries(locales).map(([lang, messages]) => {
      const target = leaves(messages);
      return [
        lang,
        Object.fromEntries(
          Object.entries(french).map(([key, text]) => [
            text,
            target[key] ?? text,
          ]),
        ),
      ];
    }),
  ) as Record<Locale, Record<string, string>>;
const extra: Record<string, [string, string, string, string]> = {
  "Mon espace intervenant": [
    "My worker area",
    "Mi espacio profesional",
    "Mein Mitarbeiterbereich",
    "Mitt medarbetarområde",
  ],
  "Mon accompagnement à domicile": [
    "My home assistance",
    "Mi ayuda a domicilio",
    "Meine Alltagshilfe",
    "Min hemhjälp",
  ],
  "Mes bénéficiaires": [
    "My beneficiaries",
    "Mis beneficiarios",
    "Meine betreuten Personen",
    "Mina omsorgstagare",
  ],
  "Ajouter un bénéficiaire": [
    "Add a beneficiary",
    "Añadir un beneficiario",
    "Betreute Person hinzufügen",
    "Lägg till omsorgstagare",
  ],
  "Nom du bénéficiaire": [
    "Beneficiary name",
    "Nombre del beneficiario",
    "Name der betreuten Person",
    "Omsorgstagarens namn",
  ],
  "Adresse du domicile": [
    "Home address",
    "Dirección del domicilio",
    "Wohnadresse",
    "Hemadress",
  ],
  "Créer le dossier": [
    "Create the record",
    "Crear la ficha",
    "Akte anlegen",
    "Skapa profil",
  ],
  "Réserver une prestation": [
    "Book a service",
    "Reservar un servicio",
    "Leistung buchen",
    "Boka en tjänst",
  ],
  "Votre besoin": ["Your needs", "Sus necesidades", "Ihr Bedarf", "Dina behov"],
  "Votre créneau": ["Your time slot", "Su horario", "Ihr Termin", "Din tid"],
  Récapitulatif: ["Summary", "Resumen", "Übersicht", "Sammanfattning"],
  Bénéficiaire: [
    "Beneficiary",
    "Beneficiario",
    "Betreute Person",
    "Omsorgstagare",
  ],
  Prestation: ["Service", "Servicio", "Leistung", "Tjänst"],
  "Durée en minutes": [
    "Duration in minutes",
    "Duración en minutos",
    "Dauer in Minuten",
    "Längd i minuter",
  ],
  "Jour souhaité": [
    "Preferred date",
    "Día deseado",
    "Wunschtag",
    "Önskat datum",
  ],
  "Code promotionnel": [
    "Promotion code",
    "Código promocional",
    "Aktionscode",
    "Kampanjkod",
  ],
  "Voir les créneaux disponibles": [
    "See available times",
    "Ver horarios disponibles",
    "Verfügbare Termine ansehen",
    "Se lediga tider",
  ],
  "Modifier ma recherche": [
    "Change my search",
    "Modificar mi búsqueda",
    "Suche ändern",
    "Ändra min sökning",
  ],
  "Changer de créneau": [
    "Change time slot",
    "Cambiar horario",
    "Termin ändern",
    "Ändra tid",
  ],
  "Envoyer ma demande": [
    "Send my request",
    "Enviar mi solicitud",
    "Anfrage senden",
    "Skicka min förfrågan",
  ],
  "Mes interventions": [
    "My visits",
    "Mis intervenciones",
    "Meine Einsätze",
    "Mina besök",
  ],
  "Suivi des interventions": [
    "Visit tracking",
    "Seguimiento de intervenciones",
    "Einsatzübersicht",
    "Besöksöversikt",
  ],
  "Aujourd’hui": ["Today", "Hoy", "Heute", "Idag"],
  "Les 7 prochains jours": [
    "Next 7 days",
    "Próximos 7 días",
    "Nächste 7 Tage",
    "Kommande 7 dagar",
  ],
  "Toutes les dates": [
    "All dates",
    "Todas las fechas",
    "Alle Termine",
    "Alla datum",
  ],
  Historique: ["History", "Historial", "Verlauf", "Historik"],
  "À venir et en cours": [
    "Upcoming and ongoing",
    "Próximas y en curso",
    "Bevorstehend und laufend",
    "Kommande och pågående",
  ],
  Toutes: ["All", "Todas", "Alle", "Alla"],
  "À confirmer": [
    "Awaiting confirmation",
    "Por confirmar",
    "Bestätigung ausstehend",
    "Väntar på bekräftelse",
  ],
  Confirmée: ["Confirmed", "Confirmada", "Bestätigt", "Bekräftad"],
  "En cours": ["In progress", "En curso", "Laufend", "Pågår"],
  Terminée: ["Completed", "Finalizada", "Abgeschlossen", "Avslutad"],
  Annulée: ["Cancelled", "Cancelada", "Abgesagt", "Avbokad"],
  "Je suis en route": [
    "I am on my way",
    "Estoy en camino",
    "Ich bin unterwegs",
    "Jag är på väg",
  ],
  "Je suis arrivé": [
    "I have arrived",
    "He llegado",
    "Ich bin angekommen",
    "Jag har kommit fram",
  ],
  "Commencer l’intervention": [
    "Start the visit",
    "Iniciar la intervención",
    "Einsatz beginnen",
    "Starta besöket",
  ],
  "Terminer l’intervention": [
    "Complete the visit",
    "Finalizar la intervención",
    "Einsatz abschließen",
    "Avsluta besöket",
  ],
  "Compte rendu": [
    "Visit report",
    "Informe",
    "Einsatzbericht",
    "Besöksrapport",
  ],
  "Durée déclarée en minutes": [
    "Reported duration in minutes",
    "Duración declarada en minutos",
    "Gemeldete Dauer in Minuten",
    "Rapporterad längd i minuter",
  ],
  "Enregistrer le compte rendu": [
    "Save the report",
    "Guardar el informe",
    "Bericht speichern",
    "Spara rapporten",
  ],
  "Mes demandes d’absence": [
    "My absence requests",
    "Mis solicitudes de ausencia",
    "Meine Abwesenheitsanträge",
    "Mina ledighetsansökningar",
  ],
  "Demander une absence": [
    "Request absence",
    "Solicitar ausencia",
    "Abwesenheit beantragen",
    "Ansök om ledighet",
  ],
  Début: ["Start", "Inicio", "Beginn", "Start"],
  Fin: ["End", "Fin", "Ende", "Slut"],
  Motif: ["Reason", "Motivo", "Grund", "Orsak"],
  Congé: ["Leave", "Vacaciones", "Urlaub", "Ledighet"],
  Formation: ["Training", "Formación", "Fortbildung", "Utbildning"],
  Autre: ["Other", "Otro", "Sonstiges", "Annat"],
  "Régler l’acompte": [
    "Pay deposit",
    "Pagar el anticipo",
    "Anzahlung bezahlen",
    "Betala handpenning",
  ],
  "Annuler l’intervention": [
    "Cancel the visit",
    "Cancelar la intervención",
    "Einsatz absagen",
    "Avboka besöket",
  ],
  "Demander le report": [
    "Request rescheduling",
    "Solicitar cambio de fecha",
    "Terminverschiebung anfragen",
    "Begär ombokning",
  ],
  "Nouveau début": [
    "New start time",
    "Nuevo inicio",
    "Neuer Beginn",
    "Ny starttid",
  ],
  "Ajouter au calendrier": [
    "Add to calendar",
    "Añadir al calendario",
    "Zum Kalender hinzufügen",
    "Lägg till i kalendern",
  ],
  "Télécharger ma facture émise": [
    "Download issued invoice",
    "Descargar mi factura emitida",
    "Ausgestellte Rechnung herunterladen",
    "Ladda ner utfärdad faktura",
  ],
  "Donner mon avis": [
    "Leave a review",
    "Dar mi opinión",
    "Bewertung abgeben",
    "Lämna omdöme",
  ],
  "Note sur 5": [
    "Rating out of 5",
    "Nota sobre 5",
    "Bewertung von 5",
    "Betyg av 5",
  ],
  "Votre avis": ["Your review", "Su opinión", "Ihre Bewertung", "Ditt omdöme"],
  Enregistrer: ["Save", "Guardar", "Speichern", "Spara"],
  "Enregistré.": ["Saved.", "Guardado.", "Gespeichert.", "Sparat."],
  "Contacter l’équipe": [
    "Contact the team",
    "Contactar al equipo",
    "Team kontaktieren",
    "Kontakta teamet",
  ],
  Objet: ["Subject", "Asunto", "Betreff", "Ämne"],
  "Votre message": [
    "Your message",
    "Su mensaje",
    "Ihre Nachricht",
    "Ditt meddelande",
  ],
  "Préférences d’accompagnement": [
    "Support preferences",
    "Preferencias de acompañamiento",
    "Betreuungswünsche",
    "Önskemål om stöd",
  ],
  "Langue souhaitée": [
    "Preferred language",
    "Idioma preferido",
    "Bevorzugte Sprache",
    "Önskat språk",
  ],
  "Ajouter une adresse": [
    "Add an address",
    "Añadir una dirección",
    "Adresse hinzufügen",
    "Lägg till adress",
  ],
  "Adresse complète": [
    "Full address",
    "Dirección completa",
    "Vollständige Adresse",
    "Fullständig adress",
  ],
  "Utiliser cette adresse": [
    "Use this address",
    "Usar esta dirección",
    "Diese Adresse verwenden",
    "Använd adressen",
  ],
  "Mode simplifié": [
    "Simplified mode",
    "Modo simplificado",
    "Einfacher Modus",
    "Förenklat läge",
  ],
  "Taille du texte": [
    "Text size",
    "Tamaño del texto",
    "Textgröße",
    "Textstorlek",
  ],
  "Vue d’ensemble": ["Overview", "Vista general", "Übersicht", "Översikt"],
  "Gestion avancée": [
    "Advanced management",
    "Gestión avanzada",
    "Erweiterte Verwaltung",
    "Avancerad hantering",
  ],
  Intervenants: ["Workers", "Profesionales", "Mitarbeitende", "Medarbetare"],
  Prestations: ["Services", "Servicios", "Leistungen", "Tjänster"],
  Interventions: ["Visits", "Intervenciones", "Einsätze", "Besök"],
  Facturation: ["Billing", "Facturación", "Rechnungen", "Fakturering"],
};
for (const [text, values] of Object.entries({
  ...extra,
  ...interfaceTranslations,
}))
  (["en", "es", "de", "sv"] as const).forEach((lang, i) => {
    lookups[lang][text] = values[i];
  });
const Context = createContext({ locale: "fr" as Locale, t: (s: string) => s });
export const useHomeText = () => useContext(Context).t;
export function HomePreferences({ children }: { children: ReactNode }) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const [locale, setLocale] = useState<Locale>("fr"),
    [large, setLarge] = useState(false),
    [simple, setSimple] = useState(false);
  useEffect(() => {
    try {
      const p = JSON.parse(
        localStorage.getItem("home-assistance-preferences") ?? "{}",
      );
      if (p.locale in locales) setLocale(p.locale);
      setLarge(p.large === true);
      setSimple(p.simple === true);
    } catch {}
  }, []);
  function save(lang: Locale, big: boolean, easy: boolean) {
    setLocale(lang);
    setLarge(big);
    setSimple(easy);
    localStorage.setItem(
      "home-assistance-preferences",
      JSON.stringify({ locale: lang, large: big, simple: easy }),
    );
  }
  const t = useCallback(
    (text: string) =>
      locale === "fr" ? text : (lookups[locale][text] ?? text),
    [locale],
  );
  return (
    <Context.Provider value={{ locale, t }}>
      <div
        className={`ha-preferences-shell ${simple ? "ha-simple" : ""}`}
        style={{ fontSize: large ? "1.2em" : undefined }}
        lang={locale}
      >
        <div className="ha-preferences-controls">
          <label>
            Langue / Language{" "}
            <select
              value={locale}
              onChange={(e) => save(e.target.value as Locale, large, simple)}
            >
              {[
                ["fr", "Français"],
                ["en", "English"],
                ["es", "Español"],
                ["de", "Deutsch"],
                ["sv", "Svenska"],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={large}
              onChange={(e) => save(locale, e.target.checked, simple)}
            />
            {t("Taille du texte")} +
          </label>
          <label>
            <input
              type="checkbox"
              checked={simple}
              onChange={(e) => save(locale, large, e.target.checked)}
            />
            {t("Mode simplifié")}
          </label>
        </div>
        {offline && <p role="status">{t(fr.common.offline)}</p>}
        {children}
      </div>
    </Context.Provider>
  );
}
