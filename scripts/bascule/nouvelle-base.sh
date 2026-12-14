#!/usr/bin/env bash
# Branche la production sur un nouveau projet Supabase déjà installé (schéma complet).
#   1. rôles de connexion de l'application (mots de passe aléatoires, jamais affichés)
#   2. réglages Supabase Auth : adresses, code à 6 chiffres, modèles d'e-mail, SMTP
#   3. variables de Production Vercel (base et Supabase) — sans déployer
# Le déploiement se fait ensuite en poussant la branche sur main.
#   scripts/bascule/nouvelle-base.sh [REF]      (REF par défaut : jfrpyjykesnrsynonzhi)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
REF=${1:-jfrpyjykesnrsynonzhi}
OLD_REF=kaedxrnfrccwsekmbbbv
SITE=https://www.studio-os.digital
PSQL=/opt/homebrew/opt/postgresql@17/bin/psql
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
umask 077

die() { echo "✖ $*" >&2; exit 1; }
ok() { echo "  ✔ $*"; }
ask() { local a; read -r -p "$1 [o/N] " a </dev/tty; [[ "$a" == [oOyY] ]]; }
sql() { supabase db query --remote="$REF" --yes "$@" >/dev/null 2>&1; }

[[ "$REF" != "$OLD_REF" ]] || die "C'est l'ancienne prod."
[[ -x "$PSQL" ]] || die "psql 17 manquant : brew install postgresql@17"
supabase projects list -o json 2>/dev/null | grep -q "\"$REF\"" || die "La CLI Supabase ne voit pas $REF (supabase login sur le bon compte)."
versions=$(supabase db query --remote="$REF" --read-only --output-format json "SELECT count(*) AS n FROM schema_versions" 2>/dev/null | grep -oE '"n": [0-9]+' | grep -oE '[0-9]+' || true)
[[ -n "$versions" && "$versions" -gt 100 ]] || die "Le schéma n'est pas installé sur $REF."
echo "Projet $REF : $versions migrations enregistrées."

# ── 1. Rôles de connexion ────────────────────────────────────────────────
echo
echo "▶ 1/3 Rôles de connexion atacuisine_web (site) et atacuisine_billing_web (facturation)"
P_WEB="$(openssl rand -hex 24)"
P_BILL="$(openssl rand -hex 24)"
cat > "$WORK/roles.sql" <<SQL
DO \$\$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='atacuisine_web') THEN ALTER ROLE atacuisine_web LOGIN NOBYPASSRLS PASSWORD '$P_WEB';
  ELSE CREATE ROLE atacuisine_web LOGIN NOBYPASSRLS PASSWORD '$P_WEB'; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='atacuisine_billing_web') THEN ALTER ROLE atacuisine_billing_web LOGIN NOBYPASSRLS PASSWORD '$P_BILL';
  ELSE CREATE ROLE atacuisine_billing_web LOGIN NOBYPASSRLS PASSWORD '$P_BILL'; END IF;
END \$\$;
GRANT atacuisine_app TO atacuisine_web;
GRANT atacuisine_addon_billing TO atacuisine_billing_web;
SQL
sql -f "$WORK/roles.sql" || die "Création des rôles refusée."
rm -f "$WORK/roles.sql"
ok "rôles créés (mots de passe aléatoires, connus seulement de Vercel)"

POOLER=""
echo "  Recherche du pooler (le rôle peut mettre une minute à y apparaître)…"
for attempt in 1 2 3 4 5 6 7 8; do
  for host in aws-0-eu-central-1.pooler.supabase.com aws-1-eu-central-1.pooler.supabase.com; do
    if PGCONNECT_TIMEOUT=8 PGPASSWORD="$P_WEB" "$PSQL" -X -tA "host=$host port=6543 dbname=postgres user=atacuisine_web.$REF sslmode=require" -c "select 1" >/dev/null 2>&1; then
      POOLER=$host; break 2
    fi
  done
  sleep 10
done
[[ -n "$POOLER" ]] || die "Connexion au pooler impossible (Dashboard → Connect → Transaction pooler pour l'adresse exacte)."
ok "pooler $POOLER"
BILL_OK=""
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
  PGCONNECT_TIMEOUT=8 PGPASSWORD="$P_BILL" "$PSQL" -X -tA "host=$POOLER port=6543 dbname=postgres user=atacuisine_billing_web.$REF sslmode=require" -c "select 1" >/dev/null 2>&1 && BILL_OK=1 && break
  sleep 10
done
[[ -n "$BILL_OK" ]] || die "Le rôle de facturation ne se connecte pas."
unsafe=$(PGPASSWORD="$P_WEB" "$PSQL" -X -tA "host=$POOLER port=6543 dbname=postgres user=atacuisine_web.$REF sslmode=require" -c \
  "SELECT (rolsuper OR rolbypassrls OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND pg_has_role(current_user,c.relowner,'MEMBER'))) FROM pg_roles WHERE rolname=current_user")
[[ "$unsafe" == f ]] || die "atacuisine_web a trop de droits : l'application le refuserait."
ok "les deux rôles se connectent, sans privilège excessif"

# ── 2. Supabase Auth ─────────────────────────────────────────────────────
echo
echo "▶ 2/3 Réglages Supabase Auth"
echo "  Envoi des e-mails (codes de connexion). Sans SMTP, seuls les membres du projet reçoivent les codes."
read -r -p "  Serveur SMTP [smtp.resend.com] : " SMTP_HOST </dev/tty; SMTP_HOST=${SMTP_HOST:-smtp.resend.com}
read -r -p "  Port [465] : " SMTP_PORT </dev/tty; SMTP_PORT=${SMTP_PORT:-465}
read -r -p "  Identifiant [resend] : " SMTP_USER </dev/tty; SMTP_USER=${SMTP_USER:-resend}
read -r -p "  Adresse d'expédition [connexion@mail.studio-os.digital] : " SMTP_FROM </dev/tty; SMTP_FROM=${SMTP_FROM:-connexion@mail.studio-os.digital}
read -r -s -p "  Mot de passe SMTP (clé API Resend re_… si Resend ; rien n'apparaît) : " SMTP_PASS </dev/tty; echo
[[ -n "$SMTP_PASS" ]] || die "Mot de passe SMTP vide."
mkdir -p "$WORK/supabase/templates"
for f in code-connexion code-inscription reset-password change-email; do
  cp "docs/platform/email-templates/$f.html" "$WORK/supabase/templates/"
done
cat > "$WORK/supabase/config.toml" <<TOML
project_id = "$REF"

[auth]
site_url = "$SITE"
additional_redirect_urls = ["$SITE/connexion/confirmation**", "https://studio-os.digital/connexion/confirmation**"]
minimum_password_length = 12
password_requirements = "lower_upper_letters_digits_symbols"

[auth.email]
enabled = true
enable_confirmations = true
otp_length = 6
otp_expiry = 600
max_frequency = "60s"

[auth.email.smtp]
enabled = true
host = "$SMTP_HOST"
port = $SMTP_PORT
user = "$SMTP_USER"
pass = "env(STUDIO_SMTP_PASS)"
admin_email = "$SMTP_FROM"
sender_name = "STUDIO S"

[auth.email.template.confirmation]
subject = "Votre code de confirmation STUDIO S"
content_path = "./supabase/templates/code-inscription.html"

[auth.email.template.magic_link]
subject = "Votre code de connexion STUDIO S"
content_path = "./supabase/templates/code-connexion.html"

[auth.email.template.recovery]
subject = "Choisissez un nouveau mot de passe – STUDIO S"
content_path = "./supabase/templates/reset-password.html"

[auth.email.template.email_change]
subject = "Confirmez votre nouvelle adresse – STUDIO S"
content_path = "./supabase/templates/change-email.html"
TOML
export STUDIO_SMTP_PASS="$SMTP_PASS"
(cd "$WORK" && supabase config push --remote="$REF" --workdir "$WORK" --yes >/dev/null 2>&1) || die "Réglages Auth refusés par Supabase."
unset STUDIO_SMTP_PASS
# Avec Resend, la même clé sert aussi aux e-mails envoyés par l'application (clients, CRM).
RESEND_KEY=""; [[ "$SMTP_HOST" == smtp.resend.com && "$SMTP_PASS" == re_* ]] && RESEND_KEY="$SMTP_PASS"
unset SMTP_PASS
ok "adresses, code à 6 chiffres (10 min), mots de passe forts, modèles français, SMTP $SMTP_HOST"

# ── 3. Vercel ────────────────────────────────────────────────────────────
echo
echo "▶ 3/3 Variables de Production Vercel (projet studio-os)"
KEY=$(supabase projects api-keys --project-ref "$REF" -o json 2>/dev/null | python3 -c "
import sys,json
d=json.load(sys.stdin); d=d.get('keys',d) if isinstance(d,dict) else d
pub=[k.get('api_key') for k in d if (k.get('type')=='publishable' or k.get('name')=='anon') and k.get('api_key')]
print(sorted(pub, key=lambda k: not k.startswith('sb_publishable_'))[0] if pub else '')")
[[ "$KEY" == sb_publishable_* || "$KEY" == eyJ* ]] || die "Clé publiable introuvable."
ok "clé publiable du projet récupérée"
EMAIL_FROM=""
if [[ -n "$RESEND_KEY" ]]; then
  read -r -p "  Expéditeur des e-mails de l'application [contact@mail.studio-os.digital] : " EMAIL_FROM </dev/tty
  EMAIL_FROM=${EMAIL_FROM:-contact@mail.studio-os.digital}
fi
echo "  Vont changer : SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, DATABASE_URL, STUDIO_BILLING_DATABASE_URL${RESEND_KEY:+, RESEND_API_KEY, EMAIL_FROM}."
echo "  SESSION_SECRET, Stripe et le reste ne bougent pas. Le site en ligne n'est pas touché avant le prochain déploiement."
ask "  Appliquer dans Vercel ?" || die "Vercel non modifié. Rôles et Auth sont prêts ; relancer le script pour Vercel."
add() {
  vercel env rm "$1" production --yes >/dev/null 2>&1 || true
  printf '%s' "$2" | vercel env add "$1" production >/dev/null 2>&1 || die "Vercel a refusé $1."
  ok "$1"
}
add SUPABASE_URL "https://$REF.supabase.co"
add SUPABASE_PUBLISHABLE_KEY "$KEY"
add DATABASE_URL "postgresql://atacuisine_web.$REF:$P_WEB@$POOLER:6543/postgres?sslmode=require&uselibpqcompat=true"
add STUDIO_BILLING_DATABASE_URL "postgresql://atacuisine_billing_web.$REF:$P_BILL@$POOLER:6543/postgres?sslmode=require&uselibpqcompat=true"
if [[ -n "$RESEND_KEY" ]]; then
  add RESEND_API_KEY "$RESEND_KEY"
  add EMAIL_FROM "$EMAIL_FROM"
fi
echo
echo "Terminé. Prochaine étape : déployer la branche (push sur main) puis tester $SITE/connexion."
echo "Retour arrière : vercel rollback (le déploiement actuel garde les anciennes variables)."
