#!/usr/bin/env bash
# Bascule des variables de Production Vercel vers le nouveau projet Supabase.
# Ne touche QUE la base et Supabase : SESSION_SECRET, Stripe, S3… restent tels quels,
# donc personne n'est déconnecté. Les valeurs secrètes sont tapées ici sans écho.
#
#   scripts/bascule/vercel.sh            change les variables, puis propose de déployer
#
# Retour arrière immédiat : `vercel rollback` (le déploiement précédent garde ses
# anciennes variables). Les anciennes valeurs non sensibles sont aussi copiées dans
# ~/studio-os-bascule/vercel-production-avant-*.env avant tout changement.
set -euo pipefail
cd "$(dirname "$0")/../.."

PROD_REF=kaedxrnfrccwsekmbbbv
RACINE="${BASCULE_DOSSIER:-$HOME/studio-os-bascule}"
die() { echo "✖ $*" >&2; exit 1; }

command -v vercel >/dev/null || die "CLI Vercel introuvable."
[[ -f .vercel/project.json ]] || die "Dossier non relié au projet Vercel (vercel link)."
echo "Compte Vercel : $(vercel whoami 2>/dev/null)"

umask 077
mkdir -p "$RACINE"
before="$RACINE/vercel-production-avant-$(date -u +%Y%m%dT%H%M%SZ).env"
vercel env pull "$before" --environment=production --yes >/dev/null
echo "Copie des variables actuelles : $before"
present() { grep -qE "^$1=" "$before"; }

read -r -p "Référence du NOUVEAU projet Supabase : " REF </dev/tty
[[ "$REF" =~ ^[a-z0-9]{20}$ ]] || die "Référence invalide."
[[ "$REF" != "$PROD_REF" ]] || die "C'est la référence de l'ancien projet."

ask_db() { # variable rôle → URL
  local url
  read -r -s -p "$1 (rôle $2) : " url </dev/tty; echo >&2
  [[ "$url" == postgresql://"$2".$REF:* ]] || die "$1 doit commencer par postgresql://$2.$REF:"
  echo "$url"
}

read -r -p "Clé publiable du nouveau projet (Settings → API Keys) : " KEY </dev/tty
[[ "$KEY" == sb_publishable_* || "$KEY" == eyJ* ]] || die "Clé publiable invalide."
DB=$(ask_db DATABASE_URL atacuisine_web)
BILLING=$(ask_db STUDIO_BILLING_DATABASE_URL atacuisine_billing_web)
WORKER=""
if present WORKER_DATABASE_URL; then WORKER=$(ask_db WORKER_DATABASE_URL atacuisine_worker); fi

echo
echo "Variables qui vont changer en Production :"
changes=(SUPABASE_URL SUPABASE_PUBLISHABLE_KEY DATABASE_URL STUDIO_BILLING_DATABASE_URL)
[[ -n "$WORKER" ]] && changes+=(WORKER_DATABASE_URL)
for extra in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_ANON_KEY NEXT_PUBLIC_SUPABASE_ANON_KEY; do
  present "$extra" && changes+=("$extra")
done
printf '  - %s\n' "${changes[@]}"
read -r -p "Appliquer ? [o/N] " GO </dev/tty
[[ "$GO" == [oOyY] ]] || die "Rien n'a été changé."

set_env() {
  vercel env rm "$1" production --yes >/dev/null 2>&1 || true
  printf '%s' "$2" | vercel env add "$1" production >/dev/null
  echo "  ✔ $1"
}
for name in "${changes[@]}"; do
  case "$name" in
    SUPABASE_URL | NEXT_PUBLIC_SUPABASE_URL) set_env "$name" "https://$REF.supabase.co" ;;
    SUPABASE_PUBLISHABLE_KEY | NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | SUPABASE_ANON_KEY | NEXT_PUBLIC_SUPABASE_ANON_KEY) set_env "$name" "$KEY" ;;
    DATABASE_URL) set_env "$name" "$DB" ;;
    STUDIO_BILLING_DATABASE_URL) set_env "$name" "$BILLING" ;;
    WORKER_DATABASE_URL) set_env "$name" "$WORKER" ;;
  esac
done

echo
read -r -p "Déployer maintenant en production ? [o/N] " DEPLOY </dev/tty
if [[ "$DEPLOY" == [oOyY] ]]; then
  vercel deploy --prod
else
  echo "Pas de déploiement. Les variables ne servent qu'au prochain : vercel deploy --prod"
fi
