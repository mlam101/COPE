# Premiers pas avec DuelLens

## Installer DuelLens sur Windows 64 bits

**Tu utilisais COPE ?** Ferme l’ancienne version avant de lancer l’installation. DuelLens réutilise le profil existant, les favoris, les démos indexées et le fichier de synchronisation de CS2. Si tu avais épinglé l’ancien exécutable portable, épingle le nouveau fichier DuelLens à sa place.

Choisis une seule des deux versions. DuelLens inclut tout le nécessaire pour analyser une démo.

- **Installation** — Ouvre le fichier dont le nom commence par `DuelLens-Installation`. L’installation se fait pour ton compte Windows. Retrouve DuelLens sur le bureau ou dans le menu Démarrer. Les réglages de désinstallation de Windows permettent de retirer l’application.
- **Portable** — Place le fichier `DuelLens-Portable` dans un dossier permanent ou directement sur le bureau, puis double-clique dessus. Pour le garder dans la barre des tâches, lance DuelLens, fais un clic droit sur son icône puis choisis **Épingler à la barre des tâches**. Si tu déplaces ensuite le fichier, recrée le raccourci.

Les exécutables locaux sont dépourvus de signature numérique. Windows peut indiquer un éditeur inconnu. Vérifie la provenance du fichier avant de l’exécuter. Cette version ne recherche pas de mises à jour automatiquement.

## Analyser un match

Pour découvrir DuelLens sans fichier ni jeu ouvert, clique sur **Essayer avec une démo guidée**. Les trois duels de l’exercice sont fictifs.

1. Clique sur **Ouvrir une démo** ou dépose un fichier `.dem`, ZIP, RAR, 7z ou BZ2 sur la fenêtre. Si l’archive contient plusieurs démos, choisis celle à analyser.
2. Choisis un joueur dans la liste. Tu peux examiner ses duels pendant que DuelLens prépare les autres courbes. Le compteur indique combien sont disponibles. DuelLens affiche le temps écoulé puis une estimation quand il dispose de suffisamment de mesures.
3. Dans **Match**, sélectionne une manche, puis une situation sous la carte. Passe de **Avantages** à **Duels**, **Utilitaires** ou **Économie** en gardant le même instant. Dans **Duels**, clique sur une ligne pour la revoir. Fais glisser la souris sur **Vitesse et tirs** pour avancer ou reculer. **Agrandir** sur la carte cadre l’action en cours. **＋** dans la colonne **Séance** ajoute ce duel à ta sélection. **Alt + ←** et **Alt + →** permettent de revenir en arrière et d’avancer dans l’historique.

## Vérifier les données d’une démo

Depuis la 0.4.29, clique sur **Couverture** sous le nom de la démo pour voir le détail. Le calcul porte sur les tirs de tous les joueurs entre la fin du temps de gel et la fin de chaque manche, y compris les tirs hors duel. Chaque tir compte une fois. Le pourcentage indique la part des tirs pour lesquels le moteur fournit une vitesse, un seuil et un verdict connu. Il est tronqué à deux décimales pour réserver 100 % aux démos complètes. La bibliothèque affiche aussi les nombres exacts après analyse.

Sur Dust2, pour FURIA contre Spirit, le moteur a fourni les trois informations pour 3 198 tirs sur 3 199. Le tir restant figure dans le total. **Estimations locales** indique que le rapport du moteur manque. Le calcul de secours vérifie alors le zoom de l’AWP et du SSG 08 juste avant le tir lorsque la même arme était équipée.

Si deux démos portent le même nom, ouvre la bonne depuis DuelLens. La synchronisation tient compte du chemin et du nombre de ticks communiqué par CS2. Si le jeu ne donne qu’un nom ambigu, renomme une des démos pour les distinguer. En mode verrouillé, DuelLens attend que CS2 confirme la caméra du joueur demandé après un saut vers un duel.

Si un fichier de réglages ou de session contient du JSON invalide, DuelLens en conserve une copie avec le suffixe `.bak` dans le même dossier avant de réécrire le fichier. Les copies précédentes sont conservées.

## Lire le journal des tirs

Depuis la version 0.4.18, lis ensemble la **vitesse au départ du coup**, le **verdict** et les **dégâts**. La courbe décrit le déplacement entre deux positions de la démo. Le journal utilise aussi les données enregistrées au moment du tir. Un léger décalage entre les deux vitesses est donc possible.

Un joueur sous la limite de vitesse peut encore récupérer après une réception ou une activation de lunette. Un tir stabilisé peut rater sa cible. Dans le journal, **trop tôt** indique le temps qu’il aurait fallu attendre pour ralentir.

Depuis la 0.4.19, **Attente estimée** concerne la récupération de l’arme sur une première balle de rafale. Par exemple, 31 ms représentent deux ticks à 64 ticks/s. Ce délai suppose que tu ne tires pas et que tu conserves ta posture et ton mode de tir. **Imprécision résiduelle** donne l’excès par rapport à la valeur de base de l’arme. DuelLens tolère jusqu’à 10 % de la pénalité ajoutée par une balle standard. Ce repère de coaching ne garantit pas de toucher la cible.

Si les deux méthodes divergent, la ligne précise aussi le **Verdict officiel**. En cas de posture incertaine ou de mesure insuffisante, DuelLens garde ce verdict et ne propose pas de délai supplémentaire.

Le moteur fourni avec DuelLens fonctionne hors ligne. Si un tir ne peut pas être associé au rapport du moteur, son marqueur reste visible et la vitesse locale sert de repère. Ce tir est exclu du pourcentage de tirs stabilisés. L’ancienne analyse en cache est recalculée à la première ouverture après la mise à jour.

## Revoir les tirs avec la version 0.4.20

Clique sur **Tirs à revoir** dans la barre d’état. Le bilan compte une fois chaque première balle de rafale évaluée dans un duel du rapport officiel, toutes armes confondues. Il compare le joueur aux cinq autres démos les plus récemment consultées pour lui, si elles existent. Le bilan s’ouvre aussi à la fin d’un replay lancé par DuelLens quand aucune autre boîte de dialogue n’est ouverte.

- Les flèches parcourent la liste. **2D** rejoue le passage sur la carte. **CS2** lit de 1,5 seconde avant le tir à une demi-seconde après, puis met en pause. Ouvre d’abord la même démo en mode replay.
- **Freinage tardif** cherche une nouvelle pression latérale opposée dans les 150 ms avant un tir en mouvement. **Viseur ≥ 3°** signale un premier tir de duel manqué avec un écart estimé d’au moins trois degrés à la tête. La cible peut être inférée. **Déviation** inclut aussi les balles suivantes touchées par la déviation du viseur après un impact. Les filtres peuvent se recouper.
- **Ajouter à ma séance** prépare un extrait à demi-vitesse par duel local, avec une question. Les duels déjà présents conservent leurs notes. Si plusieurs tirs appartiennent au même duel, le premier du filtre détermine le passage.
- Choisis **Morts**, puis **Vue du tueur** pour revoir les cinq secondes précédant la mort. Une seconde après celle-ci, la caméra revient sur ton joueur au début de la séquence, en pause. Tu peux revenir plus tôt depuis le HUD. La caméra doit être confirmée par CS2.

Le graphique affiche les touches enregistrées, l’attente de récupération estimée en orange (REC) et le délai estimé avant que la déviation repasse sous le cône de dispersion en rose (HIT). La molette et les boutons de zoom modifient la durée de 0,25 à 10 secondes. Clique sur la durée pour rétablir quatre secondes. **Mode enregistrement** masque les commandes et les éléments interactifs. Décoche-le dans **Tirs à revoir** pour les retrouver. Cette option ne démarre aucune capture.

**TrueView** demande à CS2 d’activer sa prédiction au prochain lancement par DuelLens. Ferme CS2 avant de relancer le replay si la session est déjà ouverte. Le décalage d’affichage est estimé depuis les commandes enregistrées du joueur suivi. Le graphique conserve le temps serveur quand ces commandes manquent. Dans **Morts**, la vitesse estimée à l’écran de la victime utilise le même décalage. Ce calcul ne reconstitue pas chaque image de son écran.

## Choisir une vue

| Tu veux… | Où aller |
| --- | --- |
| Revoir tes tirs et déplacements | **Duels**. Les flèches suivent le tri et les filtres de la liste. **Effacer les filtres** rétablit tous les duels. |
| Comparer les tirs des deux adversaires | **Match → Duels**. Clique sur un tick dans **Détail des tirs** pour revoir cet instant sur la carte. |
| Travailler une séquence avec un coach | **Match → Duels** pour choisir les duels, puis **Ma séance** pour les ordonner et ajouter des questions. |
| Voir les zones, dessiner ou créer un clip | Dessine directement sur la carte de **Match**. **Tracés** affiche la liste des dessins et permet d’exporter un PNG. **Zones** et **Clips** restent disponibles sous la carte. |
| Partager le travail | **Ma séance → Partager**. Pour relire une séance JSON, il faut la même démo et le même joueur. |
| Comparer les joueurs de ce match | **Joueurs**. Ouvre la fiche d’un joueur en cliquant sur sa ligne. |
| Suivre un joueur sur plusieurs matchs | **Progression**, **Chercher un duel** ou **Objectifs**. Ces vues utilisent les démos incluses dans le suivi où ce joueur apparaît. |
| Comparer des groupes de joueurs | **Comparer des démos**. Range chaque groupe dans un dossier distinct avant de lancer l’analyse. |
| Essayer une vitesse et une arme sans démo | **Dispersion**. Les résultats sont des estimations. |

Sur l’accueil, **À l’ouverture** mémorise ton choix pour les prochaines démos. **Indexer tous les joueurs** ajoute les deux équipes au suivi local. **Lire sans indexer** conserve les fichiers récents et laisse l’index existant intact. Pour ajouter un match plus tard, clique sur **Indexer** dans **Mes démos**. Utilise le filtre **Indexées** pour retrouver les matchs déjà traités, y compris ceux que tu as exclus du suivi.

**Rechercher les démos de CS2** actualise la liste des fichiers repérés dans le dossier du jeu, ses sous-dossiers `replays` et `demos`, et les imports de DuelLens. Si tu viens de télécharger une partie dans CS2, commence par là.

**Importer un lien** accepte les liens HTTPS publics qui téléchargent directement une démo ou une archive de 2 Go maximum. Si tu as une page de match ou si le site demande une connexion, télécharge le fichier dans ton navigateur, puis ouvre-le dans DuelLens. Les fichiers téléchargés ou extraits sont conservés dans le sous-dossier `imports` des données de DuelLens. Prévois de la place pour l’archive et la démo décompressée.

## Comparer des démos

Dans **Bibliothèque → Comparer des démos**, sélectionne **Ajouter des démos…** pour choisir des fichiers ou **Ajouter des dossiers…** pour inclure leurs sous-dossiers. DuelLens regroupe les démos selon le nom du dossier qui contient chaque fichier. Deux dossiers nommés `replays` forment donc un seul groupe, même si leurs emplacements sont différents.

Pour comparer deux périodes d’entraînement, par exemple, place les premières démos dans un dossier **Avant** et les suivantes dans **Après**. Clique sur **Analyser**. Les graphiques comparent les tirs en mouvement, le freinage et la précision de chaque groupe. Le premier calcul d’une longue démo peut prendre plusieurs minutes.

Cherche ton pseudo dans **Joueurs de toutes les démos** puis clique sur tes deux lignes. Tes courbes s’ajoutent au graphique, une par groupe. Les pointillés représentent les références que tu peux cocher ou retirer. **Exporter en CSV** enregistre toutes les lignes du tableau, même si tu as saisi un pseudo dans la recherche. Vérifie le réglage **Règles DuelLens** avant l’export.

Pour retrouver un duel précis ou consulter ton évolution match par match, ouvre une démo et utilise **Progression**. Les sous-onglets **Tendances**, **Chercher un duel**, **Objectifs** et **Dispersion** restent accessibles sur le même bandeau.

## Adapter l’affichage

Utilise **FR / EN** pour changer de langue. Dans **Réglages**, choisis le thème, la couleur, la taille du texte et les animations. Le thème **Contraste élevé** aide à distinguer les éléments de l’interface.

La vue simplifiée affiche quatre indicateurs. Survole-les ou utilise la touche **Tab** pour lire leur définition. Clique sur **Mode expert** pour afficher les douze indicateurs, puis sur **Vue simplifiée** pour revenir aux quatre principaux.

## Retrouver un duel

Appuie sur **Ctrl + L** ou clique sur **Bibliothèque**. Dans **Mes démos**, cherche le nom du fichier, la carte ou le dernier joueur consulté. Clique sur l’étoile pour enregistrer un favori. **Reprendre** retrouve la fiche du dernier duel consulté pour ce fichier. La position dans CS2 se sauvegarde séparément avec **Signets**.

Coche **Rouvrir la dernière démo au démarrage** pour revenir directement à l’analyse. Quand une session replay de DuelLens tourne encore, DuelLens tente de s’y reconnecter même si cette option est désactivée.

### Déplacer un dossier de démos

DuelLens lit les fichiers `.dem` locaux à leur emplacement d’origine. L’index conserve les chemins et les résultats d’analyse. Pour un lien ou une archive, DuelLens enregistre la démo téléchargée ou extraite dans `%APPDATA%\duellens\imports`.

Si tu déplaces tes fichiers, reviens dans **Bibliothèque → Mes démos**. Clique sur **Retrouver les démos…** et choisis le nouveau dossier. DuelLens parcourt aussi les sous-dossiers et vérifie le contenu des fichiers, même renommés. Il conserve les favoris et les choix de suivi. Tu peux relancer la recherche dans un autre dossier pour les démos restantes.

## Lire la carte du duel

Dans **Match**, **Agrandir** en haut de la carte cadre la scène en cours, qu’il s’agisse d’un duel, d’un lancer ou d’un trade. **Carte** ou **Échap** rétablit le plan entier. Les chevrons changent de manche. Le pseudo indique le camp du joueur. Sur la frise, chaque barre verte correspond à une élimination du joueur et la croix à sa mort. Survole une manche pour lire ses dégâts et les noms des adversaires impliqués.

- Le bleu représente les CT et l’orange les T. La pointe indique où chacun regarde. En vue rapprochée d’un duel, le trait plein montre le trajet passé et les pointillés la suite. **Autres joueurs** affiche les autres participants encore en vie. Ce choix reste enregistré.
- Zoome avec la molette ou les boutons **−** et **+**. Maintiens **Maj** et fais glisser la carte pour la déplacer en gardant ton outil de dessin.
- Sur Nuke, en vue rapprochée du duel, **Auto** suit l’altitude du joueur analysé. **Haut** et **Bas** imposent un étage. Une flèche dans le point d’un des deux adversaires indique qu’il se trouve à l’étage supérieur ou inférieur.

DuelLens lit les plans et les échelles de l’installation locale de CS2. Une ancienne démo peut différer si la carte a été remaniée depuis. Si le plan ou les positions détaillées manquent, la vue relative reste disponible.

## Revoir le duel dans CS2

1. Ouvre Steam et ferme CS2. Depuis **Duels**, choisis le joueur à regarder avec **Joueur analysé**, puis clique sur **Lancer CS2 en mode replay**.
2. DuelLens attend que la démo démarre, puis demande la vue subjective du joueur choisi. Clique sur **Voir dans CS2** sur une fiche pour rejoindre ce duel. Si le joueur est déjà éliminé, choisis un de ses prochains duels.
3. Si l’overlay est invisible, vérifie le mode **Plein écran fenêtré** de CS2 et remets le jeu au premier plan. **Ctrl + Maj + O** affiche ou masque l’overlay. **Ctrl + Maj + E** permet de déplacer ses panneaux.

DuelLens lance cette session avec `-insecure` et un mot de passe temporaire. **Pour jouer en ligne, ferme CS2 et relance-le normalement depuis Steam.**

### Continuer à analyser le même joueur

Dans le menu **CS2** en haut de la fenêtre, active **Syncro CS2** pour que la fiche avance avec la lecture. Clique sur **Verrouiller** à côté du nom ou dans le panneau des prochains duels. Après une élimination, CS2 peut changer de caméra. La liste, les statistiques et la courbe restent celles du joueur verrouillé. Le bandeau indique le nom de la caméra quand elle montre un autre joueur.

Dans la fiche **Entre deux duels**, clique sur **Duel précédent** ou **Prochain duel** pour rejoindre le premier contact dans CS2. Les deux boutons respectent les filtres de la liste et l’ordre de la démo. Si la démo est en pause, elle le reste. Pour revoir les secondes qui précèdent le duel, utilise **Voir dans CS2** sur sa fiche.

Clique sur un prochain duel pour revenir sur le joueur analysé. Pour suivre à nouveau les changements de caméra, clique sur **Verrouillé**. Le cadenas fonctionne aussi quand **Syncro CS2** est décoché. Le verrou se réinitialise à l’ouverture d’une autre démo ou au redémarrage de DuelLens.

### Déplacer les panneaux

Fais glisser la poignée à six points de chaque panneau. Un double-clic sur la poignée rétablit sa position par défaut. Les commandes de lecture suivent le graphe tant que tu ne les as pas déplacées séparément. DuelLens mémorise tes positions pour les prochaines sessions.

## En cas de problème

Ouvre **CS2 → Diagnostic CS2** et suis les indications pour Steam, le jeu et la démo. Si tu veux uniquement consulter les statistiques, tu peux laisser CS2 fermé.

| Message ou situation | Action |
| --- | --- |
| Fichier introuvable | Clique sur **Retrouver** et sélectionne le fichier à son nouvel emplacement. Une nouvelle analyse peut être nécessaire. |
| Lecture impossible | Vérifie que le téléchargement et la décompression sont terminés. Le bouton **Détails** affiche l’erreur technique. |
| En attente de la démo | Attends le chargement de la carte. Si une autre démo est ouverte dans le jeu, clique sur **Replay connecté · Ouvrir la démo**. |
| Aucun duel affiché | Vérifie le joueur sélectionné puis remets les filtres à leur valeur initiale. |
| Besoin d’aide | Appuie sur **F1** dans la fenêtre DuelLens. |

L’historique, les analyses et les préférences sont conservés sur ce PC, y compris en version portable. La commande **Réglages → Analyses enregistrées → Effacer** demande confirmation. Elle conserve les fichiers `.dem` et les signets.

## Explorer une manche

- La bande au-dessus des manches indique le camp du joueur. Le symbole ⇄ marque les changements de camp. La bordure inférieure indique le vainqueur de chaque manche. Les chevrons autour du numéro de manche permettent de changer de manche. Les T sont orange et les CT bleus, y compris après un changement de camp. Les effectifs affichent toujours les alliés à gauche et les adversaires à droite.
- Dans **Avantages → Conversion**, sélectionne une situation comme **1v3** pour voir les manches concernées. Clique sur le score horodaté pour atteindre cet instant. Dans **Moments clés**, utilise **Début du duel** pour lancer le replay une seconde avant le premier contact. Si le contact est inconnu, le bouton indique le recul en secondes.
- Dans **Duels → Bilan du joueur**, clique sur un carré du graphique pour positionner la carte ou sur un numéro de manche pour limiter le tableau à cette manche. **Armes et précision** compare les résultats par arme et par vitesse de déplacement.
- Dans **Armes et précision**, le trait à 34 % indique le seuil de précision par rapport à la vitesse maximale du joueur avec l’arme. La vue par défaut montre les tirs stabilisés. Active **Comparer aux autres tirs** pour inclure aussi les tirs au-dessus du seuil et ceux dont la stabilisation n’a pas pu être confirmée.
- **Densité** montre où les tirs se concentrent. En comparaison, une seule courbe lissée change de couleur à 34 % pour la vitesse et à 0 ms pour le délai. L’orange indique une vitesse au-dessus du seuil ou un tir avant le passage sous le seuil. Le décompte sous la courbe de délai reste exact au tick près. Un tir dont le délai est inconnu reste dans le graphique de vitesse.
- **Cumul** part du seuil et s’en éloigne dans les deux sens. À 40 %, on lit la part des tirs au-dessus du seuil effectués entre 34 % et 40 %. À 30 %, on lit la part des tirs stabilisés effectués entre 30 % et 34 %. Le délai se lit de la même façon à partir de 0 ms. Chaque groupe a son propre total. Coche **Autres tirs sous le seuil** pour afficher en pointillés gris le groupe dont la stabilisation reste incertaine.
- Choisis **Les deux** pour voir la densité et le cumul ensemble. Clique sur une courbe pour examiner un tir ou fais glisser pour en sélectionner plusieurs. Les chevrons parcourent la sélection et **2D** rejoue le tir.
- Dans **Par arme**, la vitesse moyenne au tir est la moyenne des vitesses de déplacement du joueur en unités par seconde lors de tous les tirs en duel mesurés avec cette arme, y compris les tirs manqués et les tirs au-dessus du seuil.
- Dans **Séquences**, les filtres se combinent avec le tri du tableau. **Match entier** élargit la recherche à toutes les manches. Survole la courbe pour prévisualiser les positions ou glisse dessus pour parcourir le duel. Clique sur une ligne du **Détail des tirs** pour caler la carte sur le tir, ou sur **▶** pour le revoir dans CS2. Les flèches haut et bas parcourent les résultats filtrés.
- Dans **Avantages → Trades**, une séquence commence deux secondes avant la première mort, dans la limite de la manche.
- Pour atteindre un tick précis du match, saisis-le dans **Tick** sous la carte et valide avec Entrée.
- Zoome avec la molette. Déplace la carte avec le pointeur ou en maintenant Maj pendant le glisser. Clique sur le pourcentage pour recentrer. La séparation verticale permet de redimensionner la carte.
- Avec le crayon **Dessin libre**, maintiens le clic pour écrire ou entourer une zone. Un clic pose un point. Tu peux croiser les traits et utiliser le pointeur pour les déplacer un par un.
- La flèche est active au départ. Glisse sur une zone libre de la carte pour dessiner. Déplace un tracé par son milieu ou modifie-le par ses poignées. Un clic droit sur la carte ou dans la liste supprime le tracé. Tu peux aussi sélectionner un tracé et appuyer sur Suppr. Ctrl + Z et Ctrl + Y annulent et rétablissent tes actions.
- Avec **T**, délimite un rectangle puis écris. Entrée valide le texte, Maj + Entrée ajoute une ligne et Échap annule la saisie. Clique sur le texte pour le corriger. Tire un coin pour changer la taille du cadre et du texte.
- Dans **Clips**, survole la bande sous le curseur de lecture puis clique pour étendre la sélection. Déplace les poignées pour la raccourcir. Prévisualise avec **Lire la sélection** avant d’exporter entre 1 et 60 secondes en WebM sans son.
- **Économie** compare la valeur équipée huit ticks après le gel. Un exploit correspond à une victoire face à un camp détenant au moins 60 % de la valeur totale. Le même résultat indique un avantage perdu pour l’autre camp. La jauge ne donne aucune probabilité de victoire. Ouvre l’inventaire puis un joueur pour distinguer l’équipement porté, la réserve et les achats.
- Dans **Utilitaires**, les lancers sont groupés par joueur, alliés et ennemis. Clique sur un lancer pour isoler son effet et voir sa trajectoire si la démo le permet. Le premier calcul se fait en arrière-plan. Les icônes proviennent de l’installation locale de CS2 quand elles sont disponibles.
- Un éclair et un décompte signalent les joueurs aveuglés. Les nombres rouges indiquent les dégâts de HE. Le symbole ≈ signale une estimation.
- Pour les fumigènes, DuelLens estime les tirs dans l’axe du nuage à partir de la direction de tir, puis cherche les dégâts au même tick sur une cible située derrière. Une HE proche indique une dissipation possible. Ces indices ne prouvent ni le trajet exact d’une balle ni le blocage d’un passage.
