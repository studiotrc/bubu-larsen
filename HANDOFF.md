# BUBU LARSEN — reprise du projet

État : toutes les fonctions du brief « FINALISATION DIRECTE » sont développées et testées (260 tests unitaires, 65 E2E, build OK).

À faire côté utilisateur :
1. Décompresser, `npm run test:unit` puis `npm run build` (Node 22). Tests E2E : `node tests/e2e/run.mjs` (Playwright + Chrome).
2. Pousser sur GitHub : `.github/workflows/build.yml` compile le .dmg (macOS) et publie la PWA (GitHub Pages, HTTPS) — non testé, jamais exécuté.
3. Android / Nothing Phone : ouvrir l'adresse HTTPS de la PWA dans Chrome, « Installer l'application » — non testé sur appareil.
4. Mac : autorisation micro et .dmg non vérifiés ; écouter le Noise Generator (limiteur et arrêt d'urgence Échap testés, pas à l'oreille).

Règles du projet : exports uniquement via saveFile (app/js/lib/platform.js) ; aucune donnée utilisateur supprimée ; aucun test désactivé ; relancer `node scripts/build-worklet.mjs` après toute modification de app/js/noise/ ; jamais de .logicx prétendu ; pas de reconnaissance d'image simulée (scanner de pedalier = placement manuel assisté).

## Publication (GitHub)

- Dépôt : https://github.com/studiotrc/bubu-larsen (public : le compte est GitHub Free, Pages exige un dépôt public).
- PWA : https://studiotrc.github.io/bubu-larsen/ (Pages, source « GitHub Actions », HTTPS, chemins relatifs).
- Le workflow `.github/workflows/build.yml` tourne à chaque push sur main : tests unitaires, `npm run build:ci`, publication Pages, et .dmg universel (Intel + Apple Silicon, ton Mac est en x64) en artefact `BUBU-LARSEN-dmg` (onglet Actions, run, Artifacts). Le contrôle du .dmg (architectures, clé micro de Info.plist) est dans le résumé du job `dmg`.
- Jamais publiés (volontairement) : `assets/brand/source-*` (originaux des logos, dont celui de Counteract Records) et `assets/reference/` (images de tiers). Ils restent dans ton zip local. Le CI utilise `build:ci` (= `build` sans gen-brand) ; les logos générés (app/assets/brand, app/assets/icons, src-tauri/icons) sont versionnés. En local, `npm run build` complet reste possible avec les sources.
- La version traitée du logo de ton père (360 px, app/assets/brand/label-pere.png) est servie publiquement par la PWA : c'est inhérent à Pages.
- Le navigateur intégré de l'app Claude desktop ne sait pas enregistrer de service worker (même échec sur squoosh.app) : le service worker et le hors ligne ont été vérifiés dans un vrai Chrome sur l'URL publiée, pas dans ce navigateur.
