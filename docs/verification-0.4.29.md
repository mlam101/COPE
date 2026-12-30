# DuelLens 0.4.29 · Vérifications sur Dust2

Démo de référence `furia-vs-spirit-m2-dust2.dem`, 30 manches, Windows x64. La version de départ est la 0.4.28 intégrée dans `prod`. Les exécutables de test sont locaux et non signés.

## Analyse des tirs

Le rapport couvre 3 198 tirs sur 3 199 pendant les manches. Les 3 198 tirs comparables concordent avec les événements de dégâts sur la présence ou l’absence d’un impact. Un tir sans mesure reste dans le dénominateur.

Pour isoler le calcul de secours, `node test/dust2-quality.cjs chemin-vers-la-demo.dem` réutilise les positions aux ticks de tir et aux ticks précédents sans joindre les mesures du moteur aux tirs d’AWP. Les seuils et les états de zoom concordent pour les 105 tirs, dont 32 kills. Le tableau indique les vitesses locales, calculées sur les positions.

| Joueur | Tick | Vitesse locale | Ancien seuil | Seuil corrigé |
|---|---:|---:|---:|---:|
| sh1ro | 67 007 | 48,9 | 68 | 34 |
| molodoy | 90 405 | 67,8 | 68 | 34 |

## Application et CS2

- La version empaquetée a ouvert Dust2 et affiché 96 duels pour donk. Le panneau de couverture signale une mesure manquante. Les contrôles du replay 2D, des courbes et du HUD ont réussi.
- Dans CS2, la caméra est passée sur l’adversaire avec donk verrouillé. Le saut vers le duel 17 a retrouvé donk au tick 34 075. Les clips aux ticks 5 163, 54 988 et 121 884 ont respecté les positions de fin ou de retour attendues.
- Les tests isolés simulent les fichiers homonymes, une durée incohérente, la confirmation du mauvais joueur et les profils endommagés. Le test des signets vérifie aussi la couverture dans la bibliothèque.
- La suite Node et les contrôles complémentaires ont couvert 261 tests distincts. Trois cas propres à Cache ou Nuke restent hors du périmètre Dust2.
- Les deux paquets contiennent les mêmes exécutables de l’application et du moteur de tir, la même archive Electron et le même lecteur natif que la version testée.
