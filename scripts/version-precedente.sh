#!/usr/bin/env bash
# Ajoute à web/ une copie de l'interface d'avant les améliorations du 26/12/2026 (web/avant/),
# accessible dans Réglages > « Revenir à la version précédente ». Voir web/js/version.js.
set -euo pipefail
SHA=eaf42c0c23bf98d7b4d8b15425caf9fede6ede38
git cat-file -e "$SHA^{commit}" 2>/dev/null || git fetch --depth 1 origin "$SHA"
rm -rf web/avant
mkdir -p web/avant
git archive "$SHA" web | tar -x -C web/avant --strip-components=1
sed -i 's#<script src="js/core.js#<script src="../js/version.js?v=__BUILD__"></script>\n  &#' web/avant/index.html
grep -q 'js/version.js' web/avant/index.html
