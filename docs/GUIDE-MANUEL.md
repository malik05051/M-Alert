# Guide manuel : dépôt, workflows et paquet Arch de M-Alert

Ce guide explique comment tout faire à la main, sans agent IA : publier une version, en remplacer
une, relancer un build qui a échoué, remettre la version web en ligne et mettre à jour le paquet
pacman `m-alert`. Pour le serveur et la console d'envoi, voir `docs/GUIDE-MANUEL.md` dans
M-Alert-sender.

Tout se fait depuis GitHub (onglet **Actions**, page des **Releases**) et, si vous le préférez,
avec `git` et le terminal. Les commandes marchent dans bash et fish.

## 1. Ce qui se déclenche tout seul

| Action | Conséquence |
| --- | --- |
| Push sur une branche autre que `main` | Workflow **Applications de bureau** : construit Windows, Linux, Android et iOS (fichiers dans *Artifacts* du run), sans rien publier |
| Push sur `main` | Le même build, **plus** la version web mise en ligne par **Version web (GitHub Pages)** si `web/` a changé : elle est publique tout de suite |
| Push d'un tag `vX.Y.Z` | Build complet **et** Release `vX.Y.Z` publiée |
| Lancement manuel de **Applications de bureau** avec une version | Build complet **et** Release (option « remplacer » pour écraser une version existante) |

Les modifications qui ne touchent que des `.md` ou `docs/` ne lancent aucun build.

## 2. Travailler sans publier

1. Créez une branche : `git switch -c ma-modif`.
2. Modifiez, puis vérifiez au minimum :
   ```console
   node --check web/js/app.js
   npm run web        # http://localhost:5173
   ```
3. `git push -u origin ma-modif`, puis attendez que le run **Applications de bureau** de la branche
   soit vert (onglet **Actions**).
4. Pour livrer, fusionnez dans `main` : sur GitHub, avec **Compare & pull request** puis **Merge**,
   ou en local :
   ```console
   git switch main && git pull
   git merge ma-modif
   git push
   ```

> Si vous modifiez `web/js/common.js`, `map.js`, `banner.js` ou `sound.js`, copiez le même fichier
> dans `app/web/js/` de M-Alert-sender. Les deux copies doivent rester identiques.

## 3. Publier une nouvelle version

1. **Changez le numéro partout** (exemple : 3.3.4) :
   - `package.json` et `mobile/package.json` (`"version"`) ;
   - `web/js/version.js` (`window.MALERT_VERSION`) ;
   - `obs/m-alert.lua` (`PAGE_VERSION`) ;
   - `web/obs/index.html` (les `?v=3.3.3` deviennent `?v=3.3.4`).
2. **Réécrivez `.github/release-notes.md`** avec seulement les nouveautés de cette version : c'est
   le texte de la Release.
3. Committez et poussez sur `main`.
4. Onglet **Actions** › **Applications de bureau** › **Run workflow** :
   - *Branch* : `main` ;
   - *Version à publier* : `3.3.4` (sans « v ») ;
   - *Remplacer* : **décoché** ;
   - **Run workflow**.
5. Attendez le run vert. La Release `v3.3.4` apparaît avec l'installateur et la version portable
   Windows, l'AppImage et le `.deb` Linux, l'`.apk` Android, l'`.ipa` iOS et `SHA256SUMS.txt`.
6. Mettez à jour le paquet Arch (section 7).

Autre méthode équivalente : `git tag v3.3.4 && git push origin v3.3.4`.

Le workflow refuse de publier si la version saisie n'est pas celle de `package.json` (« La version
vX ne correspond pas à package.json ») : corrigez le numéro, poussez, relancez.

## 4. Remplacer une version déjà publiée

Pour corriger une version sans changer de numéro :

1. Poussez la correction sur `main` (et complétez `.github/release-notes.md` si besoin).
2. **Actions** › **Applications de bureau** › **Run workflow** avec la même version et
   **Remplacer coché**.
3. Le workflow supprime l'ancienne Release et son tag, puis les recrée sur le dernier commit de
   `main`. Les applications installées reconnaissent la version remplacée et proposent la mise à
   jour.
4. Mettez à jour le paquet Arch avec `pkgrel` + 1 (section 7) : sinon pacman ne voit rien de
   nouveau.

## 5. Suivre un build, relancer, lire une erreur

- **Actions** › cliquez sur le run › chaque job (`build (windows-latest)`, `build (ubuntu-latest)`,
  `android`, `ios`, `release`) affiche son journal étape par étape.
- **Relancer ce qui a échoué** : en haut à droite du run, **Re-run jobs** › **Re-run failed
  jobs**. Les jobs réussis ne sont pas refaits.
- **Faut-il relancer ?**
  | Ce que vous voyez | Cause | Que faire |
  | --- | --- | --- |
  | Job `ios` annulé, aucune étape exécutée | GitHub n'a pas trouvé de machine macOS | Relancer une fois |
  | `android` échoue sur un téléchargement (« 429 », « Could not GET ») | Serveur Maven saturé | Relancer une fois |
  | Même erreur après relance, ou erreur de compilation | Vrai problème dans le code | Lire le journal, corriger, pousser |
  | `release` ignoré (*skipped*) | Windows, Linux ou Android a échoué | Corriger ou relancer ces jobs d'abord |
- iOS peut échouer sans empêcher la Release : elle sort alors sans `.ipa`. Pour l'ajouter ensuite,
  **Re-run failed jobs** : GitHub refait `ios` puis `release`, qui complète la Release existante.
  Vous pouvez aussi remplacer la version (section 4).

## 6. Version web (GitHub Pages)

- Elle se met à jour toute seule à chaque push sur `main` qui touche `web/`.
- Pour la republier sans changement : **Actions** › **Version web (GitHub Pages)** › **Run
  workflow** sur `main`.
- Si la page ne se met plus à jour : **Settings** › **Pages** › *Source* doit être
  « GitHub Actions ».
- Le serveur calcule l'empreinte des applications officielles sur ces fichiers : après une
  modification de `web/js/` sur `main`, publiez ou remplacez aussi les applications.

## 7. Paquet Arch `m-alert` (dépôt `malik05-repo`)

Le paquet est construit à partir d'**un commit précis** de M-Alert, pas du tag : remplacer une
Release ne le change pas tant que vous ne le mettez pas à jour.

1. Trouvez le commit de la Release :
   ```console
   git ls-remote https://github.com/malik05051/M-Alert refs/tags/v3.3.4
   ```
2. Calculez la somme de l'archive de ce commit (deux fois : les deux résultats doivent être
   identiques) :
   ```console
   curl -sL https://github.com/malik05051/M-Alert/archive/<commit>.tar.gz | sha256sum
   ```
3. Dans `malik05-repo`, modifiez `m-alert/PKGBUILD` (sur GitHub, icône crayon, ou en local) :
   - `_commit=` : le hash complet ;
   - `pkgver=` : `3.3.4` ;
   - `pkgrel=` : `1` pour une nouvelle version, l'ancien + 1 pour un remplacement ;
   - la **première** ligne de `sha256sums` : la somme de l'étape 2.
4. Committez (« m-alert 3.3.4-1 ») sur `main`. Le workflow **Build and publish packages** construit,
   signe et publie tous les paquets ; attendez qu'il soit vert.
5. Sur le PC Arch :
   ```console
   sudo pacman -Syu
   pacman -Qi m-alert | grep Version
   ```

Si le build Arch est rouge pour `m-alert`, c'est en général une somme fausse (archive pas encore
stable juste après la Release : recalculez-la une minute plus tard) ou un `_commit` incomplet.
Installer le dépôt sur un PC, supprimer un paquet, revenir en arrière et utiliser les autres paquets :
voir `README.md` et `WORKFLOW_HELP.md` dans `malik05-repo`.

## 8. Revenir en arrière

- **Code** : `git revert <commit>` puis push. Ne réécrivez jamais l'historique de `main` (pas de
  `git push --force`).
- **Release cassée** : remplacez-la (section 4) par une version corrigée, ou supprimez-la sur la
  page **Releases** (bouton **Delete**), puis son tag : page **Tags**, ou
  `git push --delete origin v3.3.4`.
- **Paquet Arch** : remettez l'ancien `_commit`, `pkgver` et la somme correspondante, avec un
  `pkgrel` plus élevé que celui publié, puis poussez.

## 9. Commandes équivalentes avec GitHub CLI

```console
gh workflow run build.yml -R malik05051/M-Alert -f version=3.3.4 -f remplacer=false
gh run list -R malik05051/M-Alert --limit 3
gh run watch <id> -R malik05051/M-Alert
gh run rerun <id> --failed -R malik05051/M-Alert
gh release view v3.3.4 -R malik05051/M-Alert
```
