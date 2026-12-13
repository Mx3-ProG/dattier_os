#!/usr/bin/env bash
# Déménagement de la base de production vers un nouveau projet Supabase.
# Mode d'emploi complet : docs/platform/BASCULE-SUPABASE.md
#
#   scripts/bascule/bascule.sh sauvegarder        copie l'ancienne base dans un dossier local protégé
#   scripts/bascule/bascule.sh restaurer DOSSIER  restaure cette copie dans un projet NEUF et vide
#   scripts/bascule/bascule.sh mots-de-passe      saisit les mots de passe des rôles atacuisine_* (nouvelle base)
#   scripts/bascule/bascule.sh controler          compare l'ancienne et la nouvelle base (lecture seule)
#   scripts/bascule/bascule.sh fermer             mode maintenance « fermé » sur une base (page de maintenance)
#   scripts/bascule/bascule.sh ouvrir             mode maintenance « ouvert » sur une base
#   scripts/bascule/bascule.sh geler              ancienne base : rôles applicatifs en lecture seule
#   scripts/bascule/bascule.sh degeler            ancienne base : annule « geler » (retour arrière)
#
# Les chaînes de connexion sont demandées sans écho : elles ne sont ni affichées,
# ni écrites sur disque, ni gardées dans l'historique du terminal.
# Chaîne attendue : celle du rôle postgres via le pooler en mode session (port 5432),
#   postgresql://postgres.REF:MOT_DE_PASSE@aws-0-REGION.pooler.supabase.com:5432/postgres
set -euo pipefail
cd "$(dirname "$0")/../.."

PROD_REF=kaedxrnfrccwsekmbbbv
RACINE="${BASCULE_DOSSIER:-$HOME/studio-os-bascule}"

die() { echo "✖ $*" >&2; exit 1; }
ok() { echo "  ✔ $*"; }

find_psql() {
  local candidate
  for candidate in /opt/homebrew/opt/postgresql@17/bin/psql /usr/local/opt/postgresql@17/bin/psql "$(command -v psql || true)"; do
    [[ -x "$candidate" ]] || continue
    if [[ "$("$candidate" --version | grep -oE '[0-9]+' | head -1)" -ge 17 ]]; then
      echo "$candidate"
      return
    fi
  done
  die "psql 17 introuvable. Installer : brew install postgresql@17"
}

# Référence du projet Supabase lue dans la chaîne (postgres.REF@… ou db.REF.supabase.co).
ref_of() {
  local url=$1 ref
  ref=$(printf '%s' "$url" | sed -nE 's#^postgres(ql)?://[^.:@/]+\.([a-z0-9]{20})[:@].*#\2#p')
  [[ -n "$ref" ]] || ref=$(printf '%s' "$url" | sed -nE 's#.*@db\.([a-z0-9]{20})\.supabase\.co.*#\1#p')
  [[ -n "$ref" ]] || die "Impossible de lire la référence du projet dans la chaîne (forme attendue : postgres.REF@…)."
  echo "$ref"
}

ask_url() { # libellé → URL sur stdout
  local url
  read -r -s -p "$1 : " url </dev/tty; echo >&2
  [[ "$url" == postgres://* || "$url" == postgresql://* ]] || die "Chaîne invalide."
  echo "$url"
}

q() { "$PSQL" "$1" -X -A -t -v ON_ERROR_STOP=1 -c "$2"; }

confirm_ref() { # ref, message
  local typed
  echo "$2"
  read -r -p "Pour confirmer, tapez la référence du projet ($1) : " typed </dev/tty
  [[ "$typed" == "$1" ]] || die "Référence différente : rien n'a été fait."
}

login_roles() { # URL → rôles atacuisine_* qui peuvent se connecter
  q "$1" "SELECT rolname FROM pg_roles WHERE rolname LIKE 'atacuisine\_%' AND rolcanlogin ORDER BY 1"
}

cmd_sauvegarder() {
  command -v supabase >/dev/null || die "CLI Supabase introuvable."
  docker info >/dev/null 2>&1 || die "Docker n'est pas démarré (la CLI Supabase s'en sert pour pg_dump). Ouvrir Docker Desktop."
  local src ref dir
  src=$(ask_url "Chaîne de connexion de l'ANCIENNE base (rôle postgres)")
  ref=$(ref_of "$src")
  [[ "$ref" == "$PROD_REF" ]] || echo "⚠ Source $ref : ce n'est pas la prod habituelle ($PROD_REF)."
  dir="$RACINE/$(date -u +%Y%m%dT%H%M%SZ)-$ref"
  umask 077
  mkdir -p "$dir"
  echo "Copie de $ref vers $dir"
  supabase db dump --remote="$src" --role-only -f "$dir/roles.sql"
  ok "rôles"
  supabase db dump --remote="$src" -f "$dir/schema.sql"
  ok "structure (schémas public et app)"
  supabase db dump --remote="$src" --data-only --use-copy -f "$dir/data.sql"
  ok "données (public, app et comptes Auth)"
  # Un gel en cours ne doit pas partir avec la copie : la nouvelle base serait en lecture seule.
  if grep -q default_transaction_read_only "$dir/roles.sql"; then
    grep -v default_transaction_read_only "$dir/roles.sql" > "$dir/roles.tmp" && mv "$dir/roles.tmp" "$dir/roles.sql"
    ok "réglage de gel retiré de roles.sql"
  fi
  q "$src" "SELECT coalesce(max(version),0) FROM public.schema_versions" > "$dir/derniere-migration.txt"
  q "$src" "SELECT count(*) FROM auth.users" > "$dir/comptes-auth.txt"
  printf 'source=%s\ndate=%s\n' "$ref" "$(date -u +%FT%TZ)" > "$dir/source.txt"
  (cd "$dir" && shasum -a 256 roles.sql schema.sql data.sql > sha256.txt)
  echo
  echo "Copie terminée : $dir"
  echo "  dernière migration : $(cat "$dir/derniere-migration.txt") · comptes Auth : $(cat "$dir/comptes-auth.txt")"
  echo "Ce dossier contient des données personnelles : ne pas le partager ni le mettre dans le dépôt."
}

cmd_restaurer() {
  local dir=${1:-}
  [[ -n "$dir" && -f "$dir/source.txt" ]] || die "Usage : bascule.sh restaurer DOSSIER (créé par « sauvegarder »)."
  (cd "$dir" && shasum -a 256 -c sha256.txt >/dev/null) || die "Fichiers de $dir modifiés ou incomplets."
  local source_ref dst ref counts
  source_ref=$(sed -n 's/^source=//p' "$dir/source.txt")
  dst=$(ask_url "Chaîne de connexion de la NOUVELLE base (rôle postgres)")
  ref=$(ref_of "$dst")
  [[ "$ref" != "$source_ref" && "$ref" != "$PROD_REF" ]] || die "La cible $ref est la base d'origine : refusé."
  counts=$(q "$dst" "SELECT (SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','app'))
    || ' ' || (SELECT count(*) FROM auth.users)
    || ' ' || (SELECT count(*) FROM pg_roles WHERE rolname LIKE 'atacuisine\_%')")
  [[ "$counts" == "0 0 0" ]] || die "La cible $ref n'est pas vierge (tables, comptes, rôles : $counts). Utiliser un projet neuf."
  confirm_ref "$ref" "Restauration de la copie de $source_ref dans le projet NEUF $ref."
  "$PSQL" -X --single-transaction -v ON_ERROR_STOP=1 \
    --file "$dir/roles.sql" \
    --file "$dir/schema.sql" \
    --command 'SET session_replication_role = replica' \
    --file "$dir/data.sql" \
    --command 'SET session_replication_role = origin' \
    --dbname "$dst" >/dev/null
  ok "restauration terminée en une seule transaction"
  echo "Dernière migration : $(q "$dst" "SELECT coalesce(max(version),0) FROM public.schema_versions") (copie : $(cat "$dir/derniere-migration.txt"))"
  echo "Comptes Auth : $(q "$dst" "SELECT count(*) FROM auth.users") (copie : $(cat "$dir/comptes-auth.txt"))"
  echo
  echo "Étapes suivantes : bascule.sh mots-de-passe, puis bascule.sh controler."
}

cmd_mots_de_passe() {
  local dst ref role
  dst=$(ask_url "Chaîne de connexion de la NOUVELLE base (rôle postgres)")
  ref=$(ref_of "$dst")
  [[ "$ref" != "$PROD_REF" ]] || die "C'est la prod actuelle : les mots de passe s'y changent ailleurs."
  echo "Les mots de passe ne sont pas copiés. psql va les demander un par un (rien ne s'affiche)."
  echo "Utilisez des valeurs neuves, longues, rangées dans votre gestionnaire de mots de passe."
  for role in $(login_roles "$dst"); do
    echo "→ $role"
    "$PSQL" "$dst" -X -v ON_ERROR_STOP=1 -c "\\password $role" </dev/tty
  done
  ok "mots de passe enregistrés sur $ref"
}

cmd_controler() {
  local src dst
  src=$(ask_url "Chaîne de l'ANCIENNE base (rôle postgres)")
  dst=$(ask_url "Chaîne de la NOUVELLE base (rôle postgres)")
  [[ "$(ref_of "$src")" != "$(ref_of "$dst")" ]] || die "Les deux chaînes visent le même projet."
  ANCIENNE_DB_URL="$src" NOUVELLE_DB_URL="$dst" node --import tsx scripts/bascule/comparer-bases.ts "$@"
}

cmd_maintenance() { # fermer|ouvrir
  local url
  url=$(ask_url "Chaîne de la base à $([[ "$1" == fermer ]] && echo fermer || echo rouvrir) (rôle postgres)")
  MIGRATION_DATABASE_URL="$url" node --import tsx scripts/maintenance.ts "$1" \
    "$([[ "$1" == fermer ]] && echo "Nous déménageons nos serveurs. Le service revient dans une trentaine de minutes.")"
}

set_freeze() { # on|off
  local src ref role
  src=$(ask_url "Chaîne de l'ANCIENNE base (rôle postgres)")
  ref=$(ref_of "$src")
  if [[ "$1" == on && "$(q "$src" "SELECT mode FROM app.platform_maintenance WHERE id" 2>/dev/null)" != closed ]]; then
    echo "⚠ Le site n'est pas en maintenance « fermé » : les visiteurs verront des erreurs au lieu de la page de maintenance."
    echo "  Lancer d'abord : scripts/bascule/bascule.sh fermer"
  fi
  if [[ "$1" == on ]]; then
    confirm_ref "$ref" "Gel de $ref : l'application ne pourra plus rien y écrire (les webhooks Stripe seront rejoués par Stripe plus tard)."
  else
    confirm_ref "$ref" "Dégel de $ref : l'application pourra de nouveau y écrire."
  fi
  for role in $(login_roles "$src"); do
    if [[ "$1" == on ]]; then
      q "$src" "ALTER ROLE $role SET default_transaction_read_only = on" >/dev/null
    else
      q "$src" "ALTER ROLE $role RESET default_transaction_read_only" >/dev/null
    fi
    # Les connexions ouvertes gardent l'ancien réglage : on les ferme.
    q "$src" "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = '$role'" >/dev/null
    ok "$role $([[ "$1" == on ]] && echo 'en lecture seule' || echo 'de nouveau en écriture')"
  done
}

case "${1:-}" in sauvegarder | restaurer | mots-de-passe | controler | geler | degeler) PSQL=$(find_psql) ;; esac
case "${1:-}" in
  sauvegarder) cmd_sauvegarder ;;
  restaurer) cmd_restaurer "${2:-}" ;;
  mots-de-passe) cmd_mots_de_passe ;;
  controler) shift; cmd_controler "$@" ;;
  fermer | ouvrir) cmd_maintenance "$1" ;;
  geler) set_freeze on ;;
  degeler) set_freeze off ;;
  *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
