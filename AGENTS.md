# AGENTS.md : M-Alert

Consignes pour les agents de code IA (Claude Code, Codex, Copilot, Cursor…) qui travaillent sur
M-Alert. Lisez ce fichier en entier avant de modifier quoi que ce soit. Le même fichier existe,
adapté, dans M-Alert-sender et dans le dépôt pacman `malik05-repo`.

Le guide pas à pas pour un humain (publier, remplacer, relancer un build, mettre à jour le paquet
Arch) est dans [docs/GUIDE-MANUEL.md](docs/GUIDE-MANUEL.md).

## Les trois dépôts du projet

| Dépôt | Rôle | Visibilité | Un push sur `main`… |
| --- | --- | --- | --- |
| [malik05051/M-Alert](https://github.com/malik05051/M-Alert) (celui-ci) | Application de réception des alertes : web, bureau (Electron), mobile (Capacitor Android/iOS), incrustation OBS | public | met en ligne la version web (GitHub Pages) et lance les builds, sans publier de Release |
| [malik05051/M-Alert-sender](https://github.com/malik05051/M-Alert-sender) | Console d'envoi (Electron + mobile), serveur relais (`server/`, hébergé sur Render), détecteur de séismes (`app/detector/`) | **privé** | redéploie le serveur Render (en production) et lance les builds |
| [malik05051/malik05-repo](https://github.com/malik05051/malik05-repo) | Dépôt pacman Arch Linux `[malik05]` ; le paquet `m-alert` est dans `m-alert/` | public | reconstruit, signe et publie **tous** les paquets du dépôt |

Les applications M-Alert reçoivent les alertes du serveur (WebSocket + notifications push). Le
serveur vit dans M-Alert-sender : une fonction côté application a souvent une moitié côté serveur.

## Règles impératives

1. **Français partout** : interface, commentaires, messages de commit, notes de version. Le style
   voulu par le propriétaire est « Aucun danger est attendu », « Aucune action est nécessaire »
   (sans « n' ») dans les textes d'alerte. Ne le « corrigez » pas.
2. **Secrets** : jamais dans le dépôt, jamais dans un message, jamais demandés en conversation. Les
   clés (Météo-France, Upstash, VAPID, Discord, X, EUMETSAT, `ADMIN_PASSWORD`, `TOKEN_SECRET`…)
   vivent uniquement dans les variables d'environnement de Render. Le secret `GPG_PRIVATE_KEY` vit
   dans les secrets GitHub de `malik05-repo`.
3. **Pas de publication sans demande explicite.** Publier, c'est : pousser sur `main`, lancer le
   workflow avec une version, remplacer une Release, ou modifier `m-alert/PKGBUILD` dans
   `malik05-repo`. Le propriétaire le dit en clair (« publie », « remplace »). Sinon, travaillez sur
   une branche : un push de branche ne fait qu'un build de contrôle.
4. **Fichiers partagés identiques** entre les deux dépôts :
   `web/js/common.js`, `map.js`, `banner.js`, `sound.js` (ici) ↔ `app/web/js/` (M-Alert-sender).
   Modifiez les deux copies dans le même changement, puis vérifiez avec `cmp`.
5. **Empreinte d'intégrité** : le serveur reconnaît les applications officielles à l'empreinte
   SHA-256 de `web/js/version.js`, `common.js`, `app.js`, `map.js`, `i18n.js`, `sound.js` et
   `banner.js`. Il la calcule sur les fichiers de GitHub Pages. Toute modification de ces fichiers
   sur `main` exige donc de publier ou de remplacer les applications construites sur ce même commit.
6. **Notes de version** (`.github/release-notes.md`) : uniquement les changements de la version en
   cours. Une nouvelle version repart d'un fichier vide ; un remplacement complète le fichier
   existant.
7. **Historique** : jamais de force-push ni de réécriture de `main`. Les tags `vX.Y.Z` sont déplacés
   uniquement par le workflow de remplacement.
8. Pas d'identifiant de modèle d'IA dans les commits, le code ou les fichiers publiés.

## Structure

| Chemin | Contenu |
| --- | --- |
| `web/` | L'application elle-même (HTML/CSS/JS sans framework) : `index.html`, `js/app.js` (logique), `js/map.js` (carte Leaflet), `js/common.js` (partagé), `js/i18n.js` (FR/EN/DE/ES), `js/sound.js`, `js/banner.js`, `data/` (départements, communes NC, côtes), `media/`, `sounds/` |
| `web/obs/` | Incrustation OBS (page navigateur) ; `obs/m-alert.lua` est le script OBS qui la charge |
| `main.js`, `preload.js`, `background.js`, `updater.js` | Application de bureau Electron (fenêtre, arrière-plan, mises à jour automatiques) |
| `mobile/` | Application Capacitor : `copy-web.js` copie `web/` dans `www/` (généré, non suivi par git) ; `android/`, `ios/` contiennent le code natif (`AlertService.java`, `AlertListener.swift`…) |
| `tools/` | Scripts de génération de données (`build-coasts.js`) |
| `.github/workflows/build.yml` | Builds bureau, Android, iOS et Release |
| `.github/workflows/pages.yml` | Version web sur GitHub Pages |

## Vérifier avant de committer

Il n'y a pas de suite de tests automatisés. Au minimum :

```bash
node --check web/js/app.js            # chaque fichier JS modifié
for f in common map banner sound; do cmp web/js/$f.js ../M-Alert-sender/app/web/js/$f.js; done
npm run web                           # version web sur http://localhost:5173
```

Pour l'interface, une capture Playwright (Chromium) de `http://localhost:5173` suffit, en relevant
les erreurs `pageerror`. L'application de bureau se lance avec `npm install && npm start`.

## Numéro de version (à changer partout ensemble)

`package.json`, `mobile/package.json`, `web/js/version.js` (`MALERT_VERSION`),
`obs/m-alert.lua` (`PAGE_VERSION`), les `?v=X.Y.Z` de `web/obs/index.html`, puis
`.github/release-notes.md`. Le workflow refuse de publier si la version demandée diffère de
`package.json`.

## Publier (seulement sur demande)

Pas à pas : [docs/GUIDE-MANUEL.md](docs/GUIDE-MANUEL.md). Résumé pour un agent
qui dispose de `gh` (API REST uniquement) :

```bash
# Nouvelle version (après avoir poussé le commit sur main)
gh api -X POST repos/malik05051/M-Alert/actions/workflows/build.yml/dispatches \
  -f ref=main -f "inputs[version]=3.3.3" -f "inputs[remplacer]=false"
# Remplacer une version existante (Release et tag recréés sur le dernier commit de main)
gh api -X POST repos/malik05051/M-Alert/actions/workflows/build.yml/dispatches \
  -f ref=main -f "inputs[version]=3.3.3" -f "inputs[remplacer]=true"
# Suivre
gh api "repos/malik05051/M-Alert/actions/runs?per_page=3" \
  --jq '.workflow_runs[] | "\(.id) \(.status) \(.conclusion) \(.head_sha[0:7]) \(.event)"'
gh api repos/malik05051/M-Alert/actions/runs/<id>/jobs --jq '.jobs[] | "\(.name) \(.conclusion)"'
```

- Un job annulé **sans aucune étape exécutée** (pas de machine macOS pour iOS) ou un échec de
  téléchargement (Maven « 429 ») est un incident de GitHub : relancez une seule fois avec
  `gh api -X POST repos/malik05051/M-Alert/actions/runs/<id>/rerun-failed-jobs`. Un second échec est
  un vrai problème à corriger.
- iOS peut échouer sans bloquer la Release (l'`.ipa` manque alors) ; Windows, Linux et Android la
  bloquent.
- Après la Release, mettez à jour le paquet Arch (section suivante).
- Une modification de M-Alert touche souvent M-Alert-sender (fichiers partagés, serveur) : publiez
  les deux dépôts à la même version quand les deux changent.

## Paquet Arch (`malik05-repo`, dossier `m-alert/`)

Le paquet construit depuis **un commit précis** (`_commit`), pas depuis le tag : remplacer une
Release ne casse donc pas le paquet, mais ne le met pas à jour non plus. Une fois le tag `vX.Y.Z`
publié (et après chaque remplacement) :

1. `git ls-remote https://github.com/malik05051/M-Alert refs/tags/vX.Y.Z` donne le commit.
2. Dans `m-alert/PKGBUILD` : `_commit=` (hash complet), `pkgver=`, `pkgrel=` (1 pour une nouvelle
   version ; +1 pour un remplacement de la même version, sinon pacman ne voit rien).
3. Première valeur de `sha256sums` : `curl -sL https://github.com/malik05051/M-Alert/archive/<commit>.tar.gz | sha256sum`
   (ou `makepkg -g`). Calculez-la deux fois : GitHub doit renvoyer la même archive.
4. Commit « m-alert X.Y.Z-N », push sur `main` de `malik05-repo`, puis attendez que le workflow
   **Build and publish packages** soit vert.

Ne touchez pas aux autres paquets de ce dépôt (Limine, neuralscreen, systemd-arab-edition…) sans
demande. Leur mode d'emploi est dans `WORKFLOW_HELP.md` de `malik05-repo`.

## Pièges connus

- `mobile/www/` est régénéré à chaque build : ne le modifiez pas, modifiez `web/`.
- Sur mobile, `web/js/app.js` tourne dans Capacitor : testez avec `isMobileApp` en tête (pas de
  vidéo de test sur mobile, notifications natives à part).
- Le serveur Render gratuit redémarre souvent : sans Upstash, il perd les alertes en cours.
- La version web (`main` → GitHub Pages) est en ligne dès le push : un bug poussé sur `main` est
  immédiatement public, même sans Release.
