# BUBU LARSEN — reprise du projet

État : toutes les fonctions du brief « FINALISATION DIRECTE » sont développées et testées (269 tests unitaires, 69 E2E, build OK).

À faire côté utilisateur :
1. Décompresser, `npm run test:unit` puis `npm run build` (Node 22). Tests E2E : `node tests/e2e/run.mjs` (Playwright + Chrome).
2. Pousser sur GitHub : `.github/workflows/build.yml` compile le .dmg (macOS) et publie la PWA (GitHub Pages, HTTPS) — non testé, jamais exécuté.
3. Android / Nothing Phone : ouvrir l'adresse HTTPS de la PWA dans Chrome, « Installer l'application » — non testé sur appareil.
4. Mac : autorisation micro et .dmg non vérifiés ; écouter le Noise Generator (limiteur et arrêt d'urgence Échap testés, pas à l'oreille).

Règles du projet : exports uniquement via saveFile (app/js/lib/platform.js) ; aucune donnée utilisateur supprimée ; aucun test désactivé ; relancer `node scripts/build-worklet.mjs` après toute modification de app/js/noise/ ; jamais de .logicx prétendu ; pas de reconnaissance d'image simulée (scanner de pedalier = placement manuel assisté).

## Publication (GitHub)

- Dépôt : https://github.com/studiotrc/bubu-larsen (public : le compte est GitHub Free, Pages exige un dépôt public).
- PWA : https://studiotrc.github.io/bubu-larsen/ (Pages, source « GitHub Actions », HTTPS, chemins relatifs).
- Le workflow `.github/workflows/build.yml` tourne à chaque push sur main : tests unitaires, `npm run build:ci`, publication Pages, et .dmg universel (Intel + Apple Silicon, ton Mac est en x64) en artefact `BUBU-LARSEN-dmg` (onglet Actions, run, Artifacts). Le contrôle du .dmg (architectures, clé micro de Info.plist) est dans le résumé du job `dmg`. Si le job dmg est annulé sans démarrer (« not acquired by Runner »), ce sont les runners macOS de GitHub qui sont saturés : relancer plus tard (Re-run failed jobs).
- Jamais publiés (volontairement) : `assets/brand/source-*` (originaux des logos, dont celui de Counteract Records) et `assets/reference/` (images de tiers). Ils restent dans ton zip local. Le CI utilise `build:ci` (= `build` sans gen-brand) ; les logos générés (app/assets/brand, app/assets/icons, src-tauri/icons) sont versionnés. En local, `npm run build` complet reste possible avec les sources.
- La version traitée du logo de ton père (360 px, app/assets/brand/label-pere.png) est servie publiquement par la PWA : c'est inhérent à Pages.
- Le navigateur intégré de l'app Claude desktop ne sait pas enregistrer de service worker (même échec sur squoosh.app) : le service worker et le hors ligne ont été vérifiés dans un vrai Chrome sur l'URL publiée, pas dans ce navigateur.

## Refonte UX (14/12/2026) : tout part du Riff Lab
- Le père ne connaît pas les accords : l'app est centrée sur trois créateurs, sans théorie. Navigation : CRÉER (01 RIFFS `#/lab/riffs`, 02 SON `#/lab/noise`, 03 PÉDALES `#/lab/pedals`), puis en retrait MES RIFFS (vault), OUTILS (`#/lab/outils` : harmonie, analyse, A/B, forensics, live, journal), MATÉRIEL.
- Accueil : les trois créateurs en grand, REC IDÉE, REPRENDRE (dernier riff/morceau/projet). Plus de cartes espaces ni de listes.
- RIFFS : voir « Riffs et son de guitare » ci-dessous (la version à couleurs et densité est abandonnée).
- SON : pupitre (JOUER, macros), preset et aléatoire, sortie ; sources, chaîne et modulation repliées dans SOUS LE CAPOT (`#nz-detail`).
- PÉDALES : `noiseTool(seed, { focus: 'pedals' })`, générateur de pédalier en tête (`noiseToolsPanel({ only: 'pedalboard' })`), puis TON PÉDALIER (chaîne éditable), sortie.
- Fiche riff : accordage + tempo visibles ; prises, TAB, notes, photos ; CLASSER (espace, projet, tags) et ACCORDS ET TONALITÉ repliés. Ancienne TAB texte visible seulement si elle a du contenu.
- Éditeur TAB : outils de saisie visibles ; mesures/structure dans MESURES ET STRUCTURE, raccourcis dans RACCOURCIS CLAVIER, suppression en bas.
- Corrigés au passage : choix de riff perdu au redessin dans un morceau (SONG ARCHITECT), forme affichée des tags fusionnés qui dépendait de l'ordre de la base.

## Riffs et son de guitare (14/12/2026) : centré MonastR
- Styles limités au groupe du père (MonastR, Marseille) : CRUST (mélodique, d-beat), SLUDGE, DOOM, POST-METAL. Aucune « couleur » (plus d'oriental, plus de gammes nommées), plus de densité. `app/js/tab/riffgen.js` : banques de progressions par style (cases sur la corde grave, mineur naturel + b2/b5 pour sludge/doom), textures (crust croches/trémolo/mélodie, sludge lourd/syncope, doom tenu/tiré, post-metal arpège/nappe), `planRiff` / `chordChoices` / `generateRiff({ progression, texture })`. Accordages : RIFF_TUNINGS (E std à drop A).
- RIFFS › CRÉER : style, accordage (retenu), longueur ; une pastille par mesure « MESURE n CASE x » : un clic passe à l'accord suivant de la palette du style. AFFINER : tempo, graine, MIDI.
- RIFFS › JOUE → TAB : décompte d'une mesure + clic (même AudioContext que le micro, capture ScriptProcessor datée), transcription `app/js/tab/transcribe.js` (attaques = éclat aigu du médiator + phase grave, creux avant regratter ; hauteur YIN ; accords de puissance ; retard d'interface estimé ; trémolo regroupé), notes douteuses listées « À VÉRIFIER ». GARDER enregistre la TAB et la prise (WAV) dans un riff.
- Fiabilité mesurée sur prises synthétiques sèches (saturation sans délai ni réverbe, clic, souffle, latence 30-90 ms), attaque juste au temps et à la hauteur : sludge ~94 %, doom ~88 %, crust ~78 %, post-metal ~12 % (arpèges qui sonnent ensemble et nappes trémolo : écrits comme l'accord, à vérifier). Jamais essayé sur une vraie guitare.
- Son : `app/js/audio/guitarRig.js` (rendu hors ligne) : corde électrique Karplus-Strong (excitation triangulaire, micro humbucker, attaque de médiator), pédales du père modélisées RAT (crust), BIG MUFF (sludge), FUZZ WAR (doom), BIG MUFF + CARBON COPY (post-metal), ampli à lampes avec affaissement, baffle 4x12, réverbe ; deux prises doublées. Pédales non modélisées (illisibles ou sur mesure) : MNSTR, boîtier noir triquetra, boîtier argent 3 boutons.
- SON (créateur) : une barre de transport collante ▶ JOUER / ■ STOP (Échap = STOP) remplace l'« arrêt d'urgence » ; étapes 1 POINT DE DÉPART, 2 COUCHES (base, drone, destruction, chacune ON/OFF), 3 BOUTONS (macros en français), 4 ÉCOUTER ET GARDER.
