# BUBU LARSEN

Environnement de travail musical pour guitaristes crust / doom / raw punk / sludge / hardcore / noise / post-metal.
**Studio TRC.** Il complète Logic Pro X (idées, riffs, expérimentations, matériel) et ne cherche jamais à le remplacer.

- **01 RIFF VAULT** — bibliothèque et composition : riffs, projets, prises audio, progressions, tablature, espaces MONASTR / PLASTMASSA. **Song Architect** (morceaux assemblés depuis des riffs existants, sans jamais les modifier), **versions** comparables et restaurables sans perte (riffs et morceaux), export groupé pour Logic Pro (ZIP : MIDI avec tempos et marqueurs, TAB, MusicXML, WAV de repère, prises audio, guide de reconstruction).
- **02 RIFF LAB** — expérimentation : harmonie (gammes, manche, degrés, mouvements), comparaison A/B de prises, analyse (niveaux, spectre, tempo, tonalité), générateur de riffs, **Noise Generator** (+ outils Random Pedalboard, Feedback Instrument, Audio Autopsy, Sonic Collision), **Forensics** (analyse d’une prise, zones réutilisables dans le Noise), **LIVE** (accordeur, spectre, niveaux, hauteur, tempo si fiable), journal.
- **03 TONE ARCHIVE** — matériel (guitares, pédales, amplis…), configurations (chaîne ordonnée, réglages par potard), variantes et comparaison. **Assistant sonore** (règles locales, uniquement ton matériel EN SERVICE, manques signalés) et **Pedalboard Scanner** (photo + repères posés à la main + liaison à l’inventaire : aucune reconnaissance d’image n’est simulée).

Local-first : aucun compte, aucun serveur, aucune dépendance d'exécution. Tout fonctionne hors ligne.

## Architecture

Un seul code (`app/`, JavaScript ES modules sans framework), deux distributions :

| | Mac | Android (Nothing Phone) |
|---|---|---|
| Enveloppe | **Tauri v2** (`src-tauri/`) → installeur `.dmg` | **PWA** (manifeste + service worker) |
| Hors ligne | l'app embarque tout | le service worker précache les 52 fichiers à la première visite |
| Stockage | IndexedDB de la WebView (persistant) | IndexedDB du navigateur (persistance demandée à l'installation) |
| Sauvegarde | export ZIP via la boîte de dialogue native | export ZIP (partage / téléchargement) |

Données : chaque fiche porte `id`, `createdAt`, `updatedAt`, `rev`, `deviceId`, `deletedAt` (suppression douce) — la structure est prête pour une synchronisation Mac ↔ Android ultérieure (fusion « le plus récent gagne », déjà utilisée par l'import de sauvegarde).
Protection contre la perte : enregistrement automatique à chaque modification et à la fermeture de l'onglet, tampons d'enregistrement micro (1 s) récupérables après un plantage, corbeille, instantanés automatiques, sauvegarde ZIP complète (audio identique octet pour octet).

## Commandes

```bash
npm install            # seulement pour les tests et la génération des icônes (rien à l'exécution)
npm run build          # génère illustrations + icônes, empreinte de version, précache → dist/
npm run serve          # http://localhost:5173 (app/) — localhost suffit pour micro + service worker
npm run test:unit      # théorie, audio, ZIP, TAB, générateur de riffs, moteur Noise (DSP identique Node/AudioWorklet)
npm run test:e2e       # Chrome réel : IndexedDB, service worker, MediaRecorder (build requis avant)
```

Si Chrome échoue avec « socket path too long », raccourcis `TMPDIR` ; `US_TMP=<dossier>` place les fichiers de test ailleurs.

## Publier la PWA (Android)

1. `npm run build`, puis publier le contenu de **`dist/`** sur n'importe quel hébergement statique **HTTPS** gratuit (GitHub Pages, Cloudflare Pages, Netlify…). Tous les chemins sont relatifs : un sous-dossier convient.
2. Sur le téléphone, ouvrir l'URL dans Chrome → menu ⋮ → **Installer l'application**. L'icône et l'écran de lancement (fond #111111) viennent du manifeste.
3. Ouvrir l'app une fois en ligne : elle est ensuite entièrement disponible hors ligne. Chaque nouvelle publication change l'empreinte du service worker et met l'app à jour au lancement suivant.
4. Le micro demande HTTPS sur mobile. Après un premier export de sauvegarde, la persistance du stockage est demandée automatiquement.

## Construire l'app Mac (.dmg)

À faire **sur un Mac** (Xcode Command Line Tools + Rust) :

```bash
cargo install tauri-cli --version "^2"
npm install && npm run build
npm run tauri:build        # → src-tauri/target/release/bundle/dmg/*.dmg
```

Non signée par défaut : au premier lancement, clic droit → Ouvrir. L'autorisation micro est déclarée (`Info.plist`, `Entitlements.plist`). Pour distribuer à d'autres personnes, signer et notariser avec un compte Apple Developer.

## Structure

```
app/            application (index.html, css/, js/{lib,audio,tab,noise,ui,views}, sw.js, manifest.webmanifest)
assets/         polices (Anton, Anonymous Pro), illustrations gravées générées, assets/reference/ = images de direction artistique (références seulement)
scripts/        gen-art, gen-art-ui, gen-icons, build-worklet (génère noise-worklet.js : à relancer après toute modif de js/noise/), build (empreinte + précache), serve
src-tauri/      enveloppe macOS (Tauri v2)
tests/          unit/ (node:test) et e2e/ (Playwright, Chrome réel)
dist/           sortie de build à publier (générée)
```

## Ce qui est vérifié, ce qui ne l'est pas

Vérifié automatiquement (tests unitaires `npm run test:unit`, une soixantaine de tests E2E dans un vrai Chrome, dont le NOISE GENERATOR avec son AudioWorklet réel et le générateur de riffs) : toutes les routes sans erreur console ni requête externe ; création/modification/persistance des riffs ; enregistrement micro réel avec lecteur et forme d'onde ; récupération après plantage en plein enregistrement ; analyse audio ; RIFF LAB ; TONE ARCHIVE ; export/import ZIP (audio identique) ; instantanés ; corbeille ; service worker + fonctionnement hors ligne (y compris depuis un sous-dossier) ; survie des données à la fermeture du navigateur ; absence de débordement à 412 px ; conformité à la CSP de `tauri.conf.json`.

**Non vérifié ici** (pas de réseau ni de Mac dans l'environnement de développement) :
- compilation Tauri et génération du `.dmg` (configuration écrite et validée syntaxiquement, jamais compilée) ;
- autorisation micro macOS et boîte de dialogue native d'enregistrement dans l'app Tauri ;
- installation sur un vrai Android / Nothing Phone (manifeste, icônes, service worker et hors ligne testés dans Chrome bureau seulement) ;
- entrée d'une vraie interface audio (le micro est un périphérique simulé en test) ;
- synchronisation Mac ↔ Android : non implémentée, seulement préparée par la structure des données.

**Noise Generator** (RIFF LAB › NOISE) : moteur DSP en JS pur (16 sources, 45 modules, Feedback Lab, granulaire, fuzz, spectral, drone, mutation, 20 presets, limiteur réel, arrêt d'urgence), vérifié en test unitaire et dans Chrome ; non écouté sur un vrai Mac ni un vrai Nothing Phone. **Générateur de riffs** (RIFF LAB › RIFFS) : 7 styles, TAB réelle exportable. **Guitar Pro** binaire : non pris en charge, voir `docs/GUITAR-PRO.md`.

**Exports** : tous passent par `saveFile` (`app/js/lib/platform.js`) : WAV, MIDI, TAB texte, MusicXML, PDF, ZIP Logic. Aucun fichier `.logicx` n’est généré : l’export Logic est un dossier de fichiers à importer, avec un guide de reconstruction. Une anomalie réelle a été corrigée : quitter la page pendant un enregistrement pouvait, selon le timing, ne plus arrêter l’enregistrement.

L'analyse de tempo et de tonalité est une estimation (une guitare saturée accordée bas reste un cas difficile), et la synthèse intégrée est une aide d'écoute, pas une simulation d'ampli.
