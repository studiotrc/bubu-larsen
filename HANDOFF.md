# BUBU LARSEN — reprise du projet

État : toutes les fonctions du brief « FINALISATION DIRECTE » sont développées et testées (260 tests unitaires, 65 E2E, build OK).

À faire côté utilisateur :
1. Décompresser, `npm run test:unit` puis `npm run build` (Node 22). Tests E2E : `node tests/e2e/run.mjs` (Playwright + Chrome).
2. Pousser sur GitHub : `.github/workflows/build.yml` compile le .dmg (macOS) et publie la PWA (GitHub Pages, HTTPS) — non testé, jamais exécuté.
3. Android / Nothing Phone : ouvrir l'adresse HTTPS de la PWA dans Chrome, « Installer l'application » — non testé sur appareil.
4. Mac : autorisation micro et .dmg non vérifiés ; écouter le Noise Generator (limiteur et arrêt d'urgence Échap testés, pas à l'oreille).

Règles du projet : exports uniquement via saveFile (app/js/lib/platform.js) ; aucune donnée utilisateur supprimée ; aucun test désactivé ; relancer `node scripts/build-worklet.mjs` après toute modification de app/js/noise/ ; jamais de .logicx prétendu ; pas de reconnaissance d'image simulée (scanner de pedalier = placement manuel assisté).
