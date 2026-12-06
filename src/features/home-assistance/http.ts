import { failure } from "@/features/platform/public";
const domainMessages = new Set([
  "Absence invalide.",
  "Accès client refusé.",
  "Accès des proches désactivé.",
  "Accès intervenant refusé.",
  "Accès refusé.",
  "Acompte déjà traité ou paiement Stripe déjà ouvert.",
  "Acompte non encaissé.",
  "Action inconnue.",
  "Action intervenant invalide.",
  "Adresse inaccessible.",
  "Aucun acompte attendu.",
  "Aucun acompte payable en ligne.",
  "Bénéficiaire inaccessible.",
  "Bénéficiaire non autorisé.",
  "Client hors établissement.",
  "Compte rendu invalide.",
  "Comptes rendus désactivés.",
  "Connectez-vous avec l’adresse invitée.",
  "Connexion requise.",
  "Connexion vérifiée requise.",
  "Créneau déjà pris ou intervenant indisponible.",
  "Créneau invalide ou préavis insuffisant.",
  "Créneau invalide.",
  "Dossier archivé.",
  "Dossier inaccessible.",
  "Dossier non transférable.",
  "Durée insuffisante.",
  "Durée seule indisponible.",
  "Délai de modification dépassé : contactez l’agence.",
  "Encaissement non autorisé.",
  "Facturation Home Assistance désactivée.",
  "Facture hors établissement.",
  "Inscription invalide.",
  "Intervenant déjà affecté à ce créneau.",
  "Intervenant indisponible, non qualifié ou capacité dépassée.",
  "Intervenant indisponible.",
  "Intervention inaccessible ou déjà terminée.",
  "Intervention inaccessible ou transition impossible.",
  "Intervention inaccessible.",
  "Intervention non payable.",
  "Invitation déjà utilisée.",
  "Invitation indisponible.",
  "Invitation invalide ou expirée.",
  "Paiement en ligne non configuré pour cette agence.",
  "Prestation indisponible ou durée insuffisante.",
  "Prestation indisponible.",
  "Préavis insuffisant.",
  "Préférences trop longues.",
  "Réservation non autorisée.",
  "Secteur aide à la personne requis.",
  "Tarif figé ou facture déjà liée.",
  "Visite non terminée.",
  "Visite non transférable ; prix figé.",
  "Étape impossible.",
]);
export function homeFailure(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "P0001" &&
    "message" in error &&
    typeof error.message === "string" &&
    domainMessages.has(error.message)
  )
    return failure(new Error(error.message));
  return failure(error);
}
