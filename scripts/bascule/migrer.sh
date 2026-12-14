#!/usr/bin/env bash
# Migrations d'une base distante, chaîne de connexion tapée sans écho.
#   scripts/bascule/migrer.sh essai       applique tout puis annule : rien n'est enregistré
#   scripts/bascule/migrer.sh appliquer   applique pour de vrai, après confirmation
set -euo pipefail
cd "$(dirname "$0")/../.."
mode=${1:-}
[[ "$mode" == essai || "$mode" == appliquer ]] || { sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
read -r -s -p "Chaîne de connexion de la base (rôle postgres, port 5432) : " url </dev/tty; echo
[[ "$url" == postgres://* || "$url" == postgresql://* ]] || { echo "Chaîne invalide."; exit 1; }
ref=$(printf '%s' "$url" | sed -nE 's#^postgres(ql)?://[^.:@/]+\.([a-z0-9]{20})[:@].*#\2#p')
echo "Projet visé : ${ref:-inconnu}"
echo "── État actuel"
MIGRATION_DATABASE_URL="$url" node --import tsx scripts/migration-status.ts
if [[ "$mode" == essai ]]; then
  echo "── Essai à blanc"
  MIGRATION_DATABASE_URL="$url" node --import tsx scripts/migrate.ts --essai
  exit 0
fi
read -r -p "Appliquer pour de vrai ? Tapez la référence du projet (${ref:-?}) : " typed </dev/tty
[[ -n "$ref" && "$typed" == "$ref" ]] || { echo "Référence différente : rien n'a été fait."; exit 1; }
echo "── Migration"
MIGRATION_DATABASE_URL="$url" node --import tsx scripts/migrate.ts
echo "── État après"
MIGRATION_DATABASE_URL="$url" node --import tsx scripts/migration-status.ts
