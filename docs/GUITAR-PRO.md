# Guitar Pro (.gp, .gp5, .gpx) — état du support

## Ce qui est pris en charge

BUBU LARSEN **ne lit pas** les fichiers Guitar Pro binaires (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`). Aucune importation partielle, approximative ou simulée n'est proposée : un bouton qui prétendrait lire ces formats serait un faux bouton.

## Pourquoi

- `.gp3`/`.gp4`/`.gp5` : format binaire propriétaire non documenté officiellement (rétro-ingénierie communautaire, nombreuses variantes selon la version du logiciel).
- `.gpx` : conteneur compressé propriétaire (BCFZ/BCFS).
- `.gp` (Guitar Pro 7+) : archive ZIP contenant un `score.gpif` (XML). Techniquement lisible, mais le schéma est volumineux et n'a pas été validé ici sur de vrais fichiers ; on ne livre pas un lecteur non testé.

## Passerelles réelles, déjà testées

| Besoin | Chemin |
| --- | --- |
| Guitar Pro → BUBU LARSEN | Dans Guitar Pro (ou TuxGuitar, gratuit) : *Exporter* → **MusicXML** ou **MIDI**, puis importer le fichier dans l'éditeur de TAB. |
| Texte / forum | Coller une tablature ASCII dans l'import texte. |
| BUBU LARSEN → Guitar Pro | Exporter en **MusicXML** ou **MIDI** depuis l'éditeur de TAB, puis ouvrir dans Guitar Pro / TuxGuitar. |
| BUBU LARSEN → Logic Pro X | Export **MIDI** (et audio rendu). |

Les formats MusicXML, MIDI, texte ASCII et PDF sont couverts par des tests (`tests/unit`, `tests/e2e`).

## Prochaine étape possible

Lecture de `.gp` (ZIP + `score.gpif`) : à entreprendre seulement avec un lot de vrais fichiers de test fournis par l'utilisateur, pour vérifier cordes, accordages, techniques et rythmes avant d'afficher le bouton.
