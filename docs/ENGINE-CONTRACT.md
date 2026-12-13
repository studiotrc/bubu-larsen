# Moteur de sound design — contrat des modules (`app/js/noise/`)

Tout le DSP du laboratoire sonore de BUBU LARSEN est du **JavaScript pur** (aucun DOM, aucun Web Audio, aucune dépendance) :
il s'exécute à l'identique dans **Node** (tests, rendu hors ligne des mutations, exports) et dans un **AudioWorklet** (temps réel).
Les contrôles de l'interface sont **générés à partir des définitions de paramètres** : un paramètre déclaré qui n'agit pas sur le son
est un bug détecté par `assertDefinition()` (`tests/unit/helpers/dsp.mjs`).

## Noyau (`core.js`, ne pas modifier sans accord)
`clamp, dbToLin, linToDb, midiToHz, hzToMidi, lerp, safe, rng(seed), gauss(r), Smooth, Biquad, OnePole, DCBlock, DelayLine, P, PCHOICE, PBOOL, toNorm, fromNorm, defaults, coerce, Params`.

## Nœud DSP (source ou effet)
```js
node = {
  set(id, value),                      // valeur en UNITÉS NATURELLES (Hz, dB, ms, 0..1…), validée/bornée (coerce). Peut être appelé à tout moment, même à chaque bloc de 32 échantillons : doit être bon marché.
  process(inL, inR, outL, outR, n),    // n ≤ 512 échantillons. Les EFFETS doivent fonctionner EN PLACE (in === out). Les SOURCES ignorent l'entrée et ÉCRASENT la sortie.
  reset(),                             // remet tous les états à zéro (silence), sans réallouer
  tail: <secondes>,                    // (optionnel) durée de queue après arrêt de l'entrée (pour l'export), 0 par défaut
  viz(): object|null,                  // (optionnel) petit objet sérialisable pour les visualisations RÉELLES (grains récents, valeur interne de modulation…)
}
```
Registre exporté par chaque fichier :
```js
export const SOURCES = { <id>: { id, label, group, params: [P(...)…], create(sr, seed) → node } };   // fichiers de sources
export const EFFECTS = { <id>: { id, label, family, params: [...], create(sr, seed) → node, intensity(t) } }; // fichiers d'effets
```
* `family` ∈ `'fuzz' | 'degrade' | 'filter' | 'time' | 'grain' | 'feedback' | 'spectral' | 'modulation' | 'resonance'` (sert à la Mutation Matrix).
* `intensity(t)` (t ∈ [0,1]) renvoie `{ paramId: valeur }` : réglage **musical** de l'effet à cette intensité (0 = subtil mais audible, 1 = radical mais utilisable). Un test vérifie que l'effet à t = 0,9 s'écarte davantage du signal sec qu'à t = 0,1.
* Libellés et textes d'interface **en français** ; identifiants en anglais minuscules (`'hardclip'`, `'bitcrusher'`…).
* `create(sr, seed)` : `sr` quelconque entre 22 050 et 96 000 Hz ; toute graine donne un son déterministe.

## Règles impératives de qualité et de sécurité
1. **Aucune allocation dans `process()`** (tampons créés dans `create`/`set` seulement), pas de `Math.random` (utiliser `rng(seed)`), pas d'objets temporaires par échantillon.
2. **Jamais de NaN / Infinity** ; tout état récursif (filtre, boucle) est protégé (`safe`, DC-block, bornage). Sortie d'un effet bornée (≈ ±8 max même au paramètre extrême) : le limiteur final du moteur est le dernier rempart, pas le seul.
3. **Pas de clics** : tout paramètre continu est lissé (`Smooth`, ≥ 8 ms) ; un changement de paramètre pendant la lecture ne produit pas de saut audible. Les paramètres de type `choice`/`int` qui changent la structure sont réalisés avec un fondu enchaîné court ou ne sont pas lissés mais sans discontinuité forte.
4. **Chaque paramètre déclaré agit réellement** sur la sortie entre son min et son max (sinon ne pas le déclarer).
5. **Boucles de réinjection** (feedback, delay, résonateurs, réverb) : gain de boucle borné **à l'intérieur** de la boucle (écrêtage doux + DC-block), l'instabilité maximale reste bornée, `reset()` coupe tout instantanément.
6. **Coût CPU** : viser ≥ 6× temps réel dans Node pour un effet courant (10 s d'audio stéréo à 48 kHz rendues en ≤ 1,7 s) et ≥ 4× pour les modules lourds (réverbes, granulaire, STFT). Mesurer et le dire dans le compte rendu.
7. Texte de tests en français, un fichier `tests/unit/noise-<module>.test.mjs` par module ; utiliser `assertDefinition` pour CHAQUE entrée du registre, plus des tests spécifiques prouvant le comportement annoncé (ex. « le Bitcrusher à 4 bits ne contient que 16 niveaux », « l'ordre des modules change le résultat », « le feedback au maximum reste borné »).

## Ce qui est fourni par le moteur (ne pas le réécrire)
`noise/engine.js` (graphe sources → chaîne → limiteur, modulation, macros, arrêt d'urgence), `noise/limiter.js`, l'interface. Les modules ci-dessous sont des briques indépendantes.

## Répartition des fichiers
| Fichier | Contenu |
|---|---|
| `noise/sources.js` | 16 sources (voir brief) |
| `noise/fx-dist.js` | distorsion / dégradation + `FuzzArchitect` |
| `noise/fx-freq.js` | filtres, peigne, formants, décaleur de fréquence, modulation en anneau |
| `noise/fx-time.js` | retards, réverbérations, pitch shift, freeze, modulation stéréo |
| `noise/feedback.js`, `noise/mod.js` | Feedback Lab, Chaos Modulator |
| `noise/stft.js`, `noise/granular.js`, `noise/spectral.js`, `noise/drone.js` | STFT, Granular Destroyer, Spectral Manipulator, Infinite Drone |

Chaque agent ne modifie QUE ses fichiers (+ ses tests). Les fichiers partagés (`core.js`, `tests/unit/helpers/dsp.mjs`) sont en lecture seule : si un besoin manque, le signaler dans le compte rendu plutôt que de les modifier.


## Intégration (état final)
`noise/registry.js` (EFFECTS, SOURCES, MACROS), `noise/engine.js`, `noise/presets.js` (20 presets d'usine), `noise/randomize.js`, `noise/mutation.js`, `noise/host.js` (AudioWorklet + repli ScriptProcessor, analyseur pour les visuels réels). `noise/noise-worklet.js` est GÉNÉRÉ par `node scripts/build-worklet.mjs` ; un test vérifie qu'il est à jour et bit-identique au rendu Node. Interface : `views/noise.js`, `ui/noiseParts.js`, `css/noise.css`.
