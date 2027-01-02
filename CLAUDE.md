# Boum : contexte pour les assistants (Claude, ChatGPT, Codex…)

Boum est un lecteur de musique personnel façon Apple Music. C'est une web app installable (PWA), sans serveur, utilisée par son auteur et sa famille, sur iPhone (Safari, écran d'accueil) et sur ordinateur (Chrome).

- En ligne : https://mattisbonora.github.io/boum/
- Version test : https://mattisbonora.github.io/boum/test/
- Dépôt : github.com/MattisBONORA/boum
- Projet Firebase : `boum-musique`

## ⚠️ IMPORTANT : ne pas toucher à la piste audio directe YouTube
**Interdiction de modifier, « nettoyer », remplacer ou supprimer cette partie sans l'accord explicite du propriétaire, demandé AVANT.** Si une autre modification risque de la toucher, même indirectement, il faut s'arrêter, le lui dire et attendre sa réponse.

Sur téléphone, le script récupère la piste audio publique que le lecteur YouTube fournit parfois, et Boum la lit avec son propre lecteur audio. Fichiers et fonctions concernés :
- `extension/passe-pubs.js` : `offerAudio`, les messages `track` et `audio`.
- `src/lib/mobile-audio.js` : tout le fichier.
- `src/lib/youtube.js` : `requestPhoneAudio`, `askForAudio` et la réception du message `audio`.
- `src/lib/player.js` : `nativeFor`, `startNative`, `preferPhoneAudio`, `usePhoneAudio` et la reprise en vidéo si la piste échoue.

L'adresse de cette piste est temporaire : elle reste en mémoire dans l'onglet, jamais dans la base locale, la synchro ou le journal.

Le script mobile (`scripts/zip-ext.mjs`) s'installe en `@inject-into content` : il essaie d'abord de démarrer dans la page, dont la piste audio directe a besoin, puis dans l'espace de l'extension si YouTube refuse (Trusted Types). **Garder les deux essais, dans cet ordre.**

Plus généralement : **ne rien retirer de ce qui marche déjà sans demander avant.**

## Langue
- **Tout en français**, en tutoyant l'utilisateur : l'interface de l'app, les commentaires du code, les messages de commit, les réponses.
- L'interface emploie les guillemets « … », l'apostrophe typographique ’ et des phrases courtes.

## Stack
- Vite 8, Preact 11, `@preact/signals` pour l'état, `idb` (IndexedDB), `vite-plugin-pwa`, Firebase (Auth et Firestore).
- Icônes Phosphor, générées dans `src/lib/icons.js` par `node scripts/gen-icons.mjs`. On n'utilise que les noms déjà présents dans ce fichier.
- Logo (choisi par le propriétaire le 24/12/2026) : un « b » en forme d'écouteur blanc avec un vinyle dedans, étiquette rouge, fond noir. Façon AirPods : branche courte, bout en métal, fente noire sur la partie ronde ; ni trou ni anneau au milieu de la branche, sinon on dirait un phare. Version claire, l'inverse : écouteur noir sur fond blanc, seulement dans l'onglet d'un navigateur en thème clair. `node scripts/gen-logo.mjs` recrée toutes les icônes ; augmenter alors « ?v= » dans `index.html` et `vite.config.js`. Animation de lancement (demande du propriétaire, 2,1 s) : tout est dans `index.html` (`#lancement`), sans JS à attendre, en `transform`/`opacity` seulement ; une fois par ouverture, passée d'un toucher, absente si un lien ouvre une page précise ou si les animations sont réduites. Elle ne doit jamais retarder le chargement. Dans le menu (`Logo` dans `src/app.jsx`), le « b » dessiné, sans carré, sert de première lettre à « oum » (demande du propriétaire) et reprend la couleur de l'app.
- Bruit de l'animation d'ouverture (demande du 27/12/2026) : `public/son-lancement.wav`, fait par `scripts/gen-son.mjs`, qui suit les moments de l'animation. Lancé après la première image, recalé sur l'animation, muet s'il arrive trop tard, si le navigateur refuse, sur iPhone et iPad. Le fabriquer dans la page bloquait l'ouverture 0,2 à 0,5 s : ne pas y revenir. Interrupteur dans Réglages → Apparence (`boum-son-lancement`, par appareil).
- Commandes : `npm install`, `npm run dev` (http://localhost:5173) et `npm run build` (produit `dist/`). `prebuild` zippe `extension/` dans `public/boum-extension.zip`.
- Fins de ligne : la plupart des fichiers sont en CRLF. Il faut garder le format existant.

## Les versions
| | Branche | Adresse |
|---|---|---|
| Principale | `main` | /boum/ |
| Test | `codex/mobile-audio` | /boum/test/ |
| Test 2 | `test-2` (partie de la version test le 22/12/2026) | /boum/test2/ |
| Test 3 | `test-3` (partie de test 2 le 23/12/2026) : Boum installé comme application depuis **Brave** | /boum/test3/ |

**Depuis le 23/12/2026, `main` contient le code de test 3**, à la demande du propriétaire. L'ancienne version principale est gardée dans la branche `sauvegarde-main-2026-12-23`. Le même code sert aux deux : `vite.config.js` reconnaît le dossier de construction (`test3-src`) pour le nom de l'app et le cache, et `index.html` reconnaît l'adresse. Pour publier : tester sur `test-3`, puis fusionner dans `main`.

- `.github/workflows/deploy.yml` construit **les trois** à chaque push sur l'une des branches, mais le workflow tourne depuis `main`. Pousser sur `main` republie donc tout. Un commit vide sur `main` republie les versions test. Si test 2 ne se construit pas, les deux autres sont publiées quand même.
- La version test est isolée : ses clés localStorage sont préfixées `test:` et ses bases IndexedDB s'appellent `test-boum…` (`test2:` et `test2-boum…` pour test 2). Les données du compte (bibliothèque, playlists, écoutes) restent synchronisées par Firestore.
- Les lecteurs ne sont pas les mêmes :
  - `main` et test 3 utilisent le même système de « relais » que la version test (voir plus bas).
- Une correction d'interface ou de bibliothèque se fait en général **sur les deux branches**.

## Ouverture sans réseau et mises à jour
- Corrigé le 24/12/2026 : les icônes étaient listées deux fois (`includeAssets` et `globPatterns`), ce qui bloquait **tout** le cache. Boum ne s'ouvrait pas sans réseau, sans aucun message. `tests/cache.test.mjs` surveille cela.
- `dontCacheBustURLsMatching` : avec `assetsDir: ''`, la valeur par défaut garde `index.html` pour toujours. Ne pas la retirer, sinon les appareils restent bloqués sur une vieille version.
- Le cache ne contient que les fichiers de l'app. Pochettes, YouTube et musique passent en direct : ne pas y ajouter de règle sans l'accord du propriétaire, qui ne veut aucun changement de vitesse.
- Corrigé le 01/01/2027 : sans réseau (ou trop lent), la vérification de l'adhésion échouait et Boum prenait cela pour un « non » : écran « Entre le code d'accès », adhésion et clé de la famille effacées. Dans `sync.js`, seul un vrai refus du serveur (`exists() === false` ou `permission-denied`) ferme l'app. Toute autre erreur passe par `unchecked` : le membre déjà reconnu reste dans Boum, et `recheck` revérifie au retour du réseau. Ne jamais traiter une erreur réseau comme une réponse.
- Un compte jamais vérifié sur l'appareil voit « Pas de connexion Internet » (état `offline`), sans entrer. Une première connexion demande toujours Internet.
- Sans réseau : l'accueil montre les titres de l'appareil (`OnDevice`), `following` saute les titres non téléchargés **seulement s'il y en a un de téléchargé après** (sinon l'attente de 30 s du réseau est conservée), et `fillFromDevice` ajoute les autres titres de l'appareil à la file. Rien ne change quand `navigator.onLine` est vrai, sauf `fromDevice` si aucun titre similaire n'est trouvé après un titre téléchargé.
- Les playlists de la famille ne sont pas gardées sur l'appareil : elles ne s'affichent pas sans réseau.
- `src/lib/update.js` : une nouvelle version recharge la page seulement si rien ne joue et si l'on ne se sert pas de Boum. Sinon, elle sert à la prochaine ouverture.

## Arborescence
- `src/app.jsx` : coquille de l'app, onglets, routes. Le routeur à base de hash est dans `src/lib/router.js` (`go('chemin')`, `route.value.query`). Changer de hash recrée la page.
- `src/lib/`
  - `store.js` : bibliothèque, titres, playlists, coups de cœur, écoutes (`plays`), réglages (`settings`, `setSetting`). Tout est en signals et enregistré dans IndexedDB.
  - `sync.js` : compte Firebase, synchro, **famille**. On y trouve le catalogue de vidéos partagé (`famVideos`), les salons de blind test, les stats et `isFamilyMember()`.
  - `player.js` : file d'attente, lecture, historique, préparation du suivant, intros sautées. C'est le cœur de l'app.
  - `youtube.js` : le lecteur YouTube IFrame officiel, la détection des pubs, la préparation et la recherche de vidéo (`findVideo`, `knownVideo`, `sharedFind`).
  - `smart.js` : aléatoire (artistes espacés, titres récents plus loin), lecture automatique (`moreLike`) et notes des titres (`rank`). `mix.js` : Mix du jour.
  - `equalizer.js` : mixage des sources audio. Pour YouTube, `extension/passe-pubs.js` refait les mêmes filtres et la même résonance (`makeRoom`) : **changer les deux ensemble** (un test compare les deux textes).
    - Huit mix : Original, Équilibré, Techno, Voix, Rap, Basses, Night (demandé par le propriétaire : basse profonde, aigus feutrés, son qui résonne, façon deuxième partie de « Mosaïque solitaire » de Damso) et Perso. Perso est ce que donnent les curseurs (`tuneMix`, clé `boum-eq-custom`).
    - Mix volontairement forts, renforcés deux fois à la demande du propriétaire (« on remarque peu de diff », 24/12/2026). ±10 dB par correction (`MAX_DB`) et gain de +5 ou +8 dB (`BOOSTS`, clé `boum-mix-gain` ; l'ancien +3 devient +5, l'ancien +5 devient +8). Mesuré sur un morceau de synthèse : Night écarte les basses des aigus de 10 dB au lieu de 5,5, crête 0,87 au plus.
    - Le passe-pubs 1.17 accepte ces valeurs. Avant, il s'arrête à ±6 dB et +5 dB : `sendGain` ne lui envoie jamais +8 (il le prendrait pour 0), et la console propose la mise à jour (`softScript`).
    - La résonance sur YouTube demande le passe-pubs 1.16. Avant, les quatre corrections marchent, sans résonance. Les graves n'entrent jamais dans la résonance (coupe à 210 Hz).
  - `sources/` : Deezer (catalogue et extraits de 30 s), Audius, Jamendo et Internet Archive (titres complets libres), fichiers locaux, paroles (LRCLIB), segments (intros).
  - `profiles.js` (avatars), `downloads.js` (hors connexion), `taste.js`, `recent.js`, `famstats.js`, `ambient.js`.
- `src/components/`
  - `mix.jsx` : la console de mixage façon DJ (platine, courbe à curseurs, pads), affichée dans les Réglages et dans « Réglages du morceau » (feuille `trackSettings`).
  - `player-ui.jsx` : mini-lecteur, grand lecteur, file « À suivre » et historique.
  - `ui.jsx` : lignes de titre, cartes.
  - `menus.jsx` : menus « … », feuilles et notifications.
  - `toast.js` : `toast(msg, { icon, ms, action: { label, run } })`.
- `src/lib/search.js` et `search-rank.js` : la page Recherche. Phrases nettoyées (« la chanson de gims avec le crime »), fautes, un titre une seule fois, artiste ou titre en premier selon leur écoute. Une demande simple ne coûte pas une requête de plus à Deezer (sauf les titres de l'artiste demandé, 1,2 s au plus). `search-rank.js` est sans réseau, testé dans `tests/search.test.mjs`.
- `src/views/` : les pages (Accueil, Explorer, Recherche, Bibliothèque, Swipe, Blind test, Récap, Réglages…).
  - Swipe : pochette plein écran qui se fond dans ses couleurs, actions à droite. Un appui = pause (après 0,32 s, le temps d'un second appui), deux appuis = J'aime, jamais l'inverse. Relancer le son reste immédiat : l'iPhone l'exige pendant le toucher. Sur ordinateur, à partir de 1 040 px, les côtés servent : l'artiste et ses titres à gauche, la suite à droite. J'aime, Ajouter et Partager sont à côté de la pochette, jamais dessus (demandé par le propriétaire) ; sur téléphone, ils restent dessus.
- `src/styles/` : CSS par zone (`components.css`, `player.css`…).
- `extension/` : extension Chrome « passe-pubs », à usage personnel. Elle est servie en zip depuis l'app.

## Fonctionnement de la lecture
- **Titres sans pub, qui démarrent tout de suite (« direct ») :** les fichiers de l'utilisateur, Audius, Jamendo et Internet Archive, lus par la balise `<audio>`.
- **Titres du catalogue Deezer :** ils sont lus en entier par le **lecteur YouTube officiel** intégré, avec une vidéo trouvée par recherche. YouTube peut y mettre des pubs.
- La vidéo choisie pour chaque titre est mémorisée (`t.yt`) et partagée avec la famille (`shareVideo`), ce qui évite de dépenser le quota de recherche.
- **Relais, version test :** des lecteurs YouTube cachés et muets chargent le titre suivant à l'avance. Ils laissent passer sa pub, puis s'arrêtent au début du morceau : c'est l'état « prêt ». Au changement de titre, le relais prend la main en fondu.
  - Sur ordinateur, il y a 3 relais (2 sous 4 Go de mémoire, 4 à partir de 8 Go) : le suivant (`next`) et les titres survolés ou choisis, qui restent prêts. Pas de deuxième titre d'avance : essayé puis retiré à la demande du propriétaire. `setWarmRoles` remet les rôles quand la file change, sans rien recharger.
  - `openPlayers` ouvre ces lecteurs vides 1,2 s après l'ouverture de l'app, sur ordinateur seulement : un titre y démarre en 0,6 s au lieu de 1,5 s (hors pub).
  - Survol : la préparation démarre au bout de 0,2 s (0,15 s dans la file et l'historique) si la vidéo est déjà connue, ou trouvée par `quickFind`, sinon à 1 s (pas de recherche avant, à cause du quota). L'anneau apparaît toujours à 1 s, et la pastille « Pub en cours » de la file en même temps que lui (`prepQuiet`, `seen`, demandé par le propriétaire). Au changement de titre, le prochain l'affiche tout de suite. Les boutons « Lire » (`prep` de `Btn`) et « Lecture » préparent aussi leur titre au survol.
  - **Ne jamais jeter une préparation en cours** pour un autre survol tant qu'un relais est libre (`relayFor`). Vu dans le journal réel du propriétaire le 23/12/2026 : un titre jeté puis relancé repart avec sa pub, puis reste bloqué plus de 20 s.
  - Un titre survolé plus d'une seconde (`seen`) garde son lecteur et son « Pub en cours » : seul un titre à peine frôlé peut être jeté. Sans lecteur libre, le nouveau survol attend dans `hoverWait` (4 au plus). À partir de 8 Go, deux lecteurs de secours (`spare`) servent si tous les autres sont pris : le propriétaire survole 5 titres en 6 s. Mesuré avec de vraies pubs : premier survolé 0,5 s après le clic au lieu de 17,2 s.
  - Clic sans rien de préparé, avec pub : 5 à 6 s le plus souvent, 13 à 19 s quand YouTube retient plus longtemps (10 essais par version, 10,1 s puis 9,2 s en moyenne). Boum n'y peut rien : ne pas promettre moins de 6 s.
  - Un titre prêt n'est jamais jeté tant qu'un lecteur de secours est vide (24/12/2026, journal réel : le propriétaire revient sur un titre survolé 7 s avant, et sa pub repartait, 4,5 s). Mesuré sur le vrai YouTube, sans pub : revenir sur un titre survolé prend 0,1 s au lieu de 0,4 à 0,7 s. Le départ rapide au survol (60 ms) demande aussi un lecteur vide (`hasRoom`). Les lecteurs de secours s'ouvrent donc en avance, un par un, quand rien ne charge (`openSpares`) : ouverts au survol, ils prenaient 1,5 s au lieu de 0,7 s.
  - **Boum caché (ordinateur) : jamais de vidéo en sourdine.** Chrome la laisse figée à 0 tant qu'on ne la voit pas, et un lecteur qui n'a jamais joué reste figé aussi. `silence` met donc le volume à 0, et `relayFor` prend un lecteur qui a déjà joué. Mesuré le 23/12/2026 : suivant prêt en 3 s au lieu de jamais.
  - Survol pendant un chargement : le titre demandé passe toujours en premier (demandé par le propriétaire). Le titre survolé est retenu (`hoverWait`), l'anneau s'affiche, et il se prépare dès que l'autre joue. Après 1 s de survol, on s'en souvient même si la souris est partie. Recherches épuisées : un message le dit une fois. Après un échec, un survol réessaie au bout de 2 s (31 s pour le suivant automatique).
  - Pub du titre demandé coupée (`adCut`, `shareWait`, ordinateur) : YouTube le retient encore 4 à 5 s, le prochain et les survolés se préparent pendant ce temps. Mesuré sur 6 titres avec de vraies pubs : suivant prêt 6,5 s au mieux après le clic au lieu de 10,1 s, sans ralentir le titre demandé (`wanted` protège son lecteur).
  - Une pause sur ordinateur ne jette **aucune** préparation (vu dans le journal réel : tout repartait avec sa pub). Sur téléphone, elle les libère, pour la batterie.
  - Titre reconnu dans le nom d'une vidéo (`rate`) : « TopBoy » vaut « Top Boy », et ce qui suit « ft. » compte aussi. Sinon le clip officiel est refusé et le titre reste en extrait.
  - Quota de recherche épuisé : un titre dont la vidéo n'est pas connue ne peut pas se préparer. Le quota est commun à toutes les versions.
  - Vérification rapide (`quickConfirm`, ordinateur seulement) : à l'événement « lecture », bonne vidéo et bonne durée suffisent. Mesuré dans Brave le 23/12/2026 sur 8 titres : son à 0,9 s au lieu de 1,8 s. Le téléphone garde les deux mesures (`sampleStartup`). Depuis le 24/12/2026, les titres préparés au survol ont la même règle (`quick` dans `ytWarm`). Mesuré contre la version du 23/12 au soir, survol de 0,3 s puis clic : 0,50 s au lieu de 0,87 s sans pub (11 et 12 lancements), 4,9 s au lieu de 5,1 s avec pub.
  - À l'ouverture sur ordinateur, le titre laissé en attente se prépare tout seul (`prepCurrent`).
  - Titres lancés sans passer par une ligne (24/12/2026, demande du propriétaire : 6 s au plus) : ils partaient toujours de zéro sur ordinateur. Une page ouverte 0,8 s prépare maintenant le titre de « Lire », le premier résultat d'une recherche et le Mix du jour (`deskPrep`, `pageWarm`) : vidéos connues seulement, uniquement dans un lecteur de secours (8 Go et plus) pour ne jamais prendre la place d'un titre écouté ou survolé, jamais avant le titre demandé ou le suivant. Un seul titre de page à la fois. « Aléatoire » tire son ordre au survol (`drawFirst`) et le clic garde ce tirage. Le bouton d'une page d'artiste et celui d'une playlist se préparent au survol.
  - Bascule (24/12/2026) : un titre déjà demandé continue de jouer au lieu d'être mis en pause et ramené au début (`finishWarm`, `wanted`). Mesuré sur 8 titres : 0,03 s au lieu de 0,13 s, et 0,64 s au pire. Souris arrêtée sur un titre : préparation à 0,06 s au lieu de 0,2 s (`startHover`), inchangée si elle ne fait que passer. Le journal note « clic » : l'attente réelle va de cette ligne au son.
  - Première note entendue deux fois (24/12/2026, corrigé) : le mix se branchait dans le lecteur 0,4 à 0,6 s après le départ et coupait le son 0,15 à 0,25 s. `sendGain` l'envoie maintenant à **tous** les lecteurs de l'ordinateur, dès leur ouverture et à la fin de chaque pub (le passe-pubs l'oublie pendant une pub) : il se branche en silence, avant le départ (`mixAhead`, 0,25 s d'attente au plus, une seule fois par lecteur). Pour vérifier : enregistrer dans le lecteur le moment de `createMediaElementSource` par rapport au son, avec le mix Night. Mesurer seulement « le premier son » ne montre pas ce défaut.
  - Le retour au début avant de rendre le son coûte 0,1 à 0,25 s : seulement si le titre a déjà joué plus de 0,12 s.
  - Titre jamais lancé (24/12/2026, journal réel : 0,5 à 0,8 s de recherche après chaque clic) : `quickFind` cherche sa vidéo dès le survol, dans la famille et sur la chaîne de l'artiste, sans recherche YouTube. Il n'accepte que la version officielle de la même durée ; sinon la recherche normale choisit, au clic ou après 1 s de survol. Au clic, la réponse de la famille est attendue 0,2 s au plus (0,4 s si le survol l'a déjà demandée).
  - Prochain titre toujours prêt (24/12/2026, journal réel du propriétaire) : à la bascule, le suivant part 0,2 s après la première note (`nextNow`) au lieu de 0,5 à 1,1 s ; pas au même instant, cela retardait le son de 0,1 s. Sa vidéo est cherchée dès la retenue de YouTube (`findNext`), une recherche en échec est réessayée 20 s après, trois fois au plus. `quickFind` trouve aussi la vidéo des deux titres d'après, sans rien charger.
  - Vidéo bien trop courte (« Cœur brisé », 168 s, relié à un extrait de 44 s mis en ligne par quelqu'un) : elle ressemblait à une pub sans fin, donc 37 s sans son et rien de préparé derrière. `rate` la refuse (`tooShort`). Déjà mémorisée ou partagée : `checkLength` demande une fois sa vraie durée à YouTube, puis `replaceShort` (player.js) en cherche une autre. Un choix fait à la main n'est jamais écarté.
  - « Corsaire » de Le Crime restait en extrait (27/12/2026) : « Lyrics Video » faisait passer sa vidéo officielle pour une copie de fan. Sur la chaîne de l'artiste, « Lyrics Video », « Exclu » et « Inédit » sont acceptés (`OK_OFFICIAL`). Même titre d'un autre artiste avec plus de 15 s d'écart : refusé (`other`). Rien d'autre : une vidéo de paroles d'un tiers, même artiste, même titre et 3 s d'écart au plus (`spare`), plutôt que l'extrait. Vérifié sur 99 titres connus : 4 manqués avant, aucun après.
  - Boum rechargé derrière une autre fenêtre : `openPlayers` attend le retour pour ouvrir les lecteurs. Avant, ils ne s'ouvraient plus du tout.
  - Un titre sans nouvelles pendant 25 s (`STALL_MAX`, pub ou non) est réessayé une fois sur un lecteur neuf, sans couper la musique en cours. Ne pas redescendre : dans Brave, « Get Lucky » a mis jusqu'à 18,7 s, et relancer à 12 s remettait l'attente à zéro jusqu'à « Réessayer ». Sur téléphone, le lecteur principal suit `startLimit` : 25 s sur Android s'il annonce « je charge », 10 s sinon, 15 s en pleine chanson. Sur iPhone, 10 s et 5 s, car Safari peut rester bloqué pour toujours. **L'attente repart à chaque changement d'état du lecteur** (`newsAt`) : sans cela, un titre qui venait de passer de « je charge » à « lecture » était jugé bloqué à cet instant, relancé de zéro, puis remplacé par l'extrait (27/12/2026 ; cause probable de « Tu m'as menti » en extrait chez le propriétaire, pas vue dans son journal). Mesuré avec processeur et réseau ralentis : 4 départs sur 7 relancés à tort et 21 s d'attente avant, aucun sur 8 et 11 s après.
  - Sur ordinateur, le suivant se prépare aussi quand Boum est caché derrière une autre fenêtre (`asleep` ne vaut que pour le téléphone). Sans cela, mesuré dans Chrome : 17,8 s et 5,4 s d'attente au lieu de 0,4 s.
  - Un lecteur neuf pour chaque titre ne réduit pas les pubs (essayé le 23/12/2026) : YouTube décide par visite.
  - Un suivant en échec est réessayé au bout de 31 s.
  - Sur téléphone, il y a 1 seul relais, pour la batterie.
  - Un titre choisi pendant l'écoute attend que sa pub soit passée avant de couper le titre en cours.
- **Espace** (`player-ui.jsx`) : pause ou lecture partout, sauf dans une case de texte, sur un bouton atteint avec Tab, et dans Swipe, Blind test et Récap, qui ont leur propre touche.
- Diagnostic : `boumDiag()` dans la console. En mode dev, `window.__boum` et `window.__boumYt` sont disponibles.
  - **Ne pas réimporter `/src/lib/player.js` depuis la console** : cela crée un 2ᵉ lecteur qui écrase le premier.

## Test 3 : application installée depuis Brave
- `src/lib/brave.js` (détection, installation) et `src/components/brave.jsx` (carte de l'accueil).
- Mesuré le 23/12/2026 sur Windows, en fenêtre d'application : Brave retire `adPlacements` et `adSlots` du lecteur intégré (0 pub prévue sur 4 titres, contre 1 par titre dans Chrome).
- Un lecteur YouTube ouvert avant l'arrivée des listes de Brave (juste après son installation) garde ses pubs jusqu'au rechargement de la page. `src/lib/brave-ads.js` propose alors de recharger.
- L'extension reste utile dans Brave pour le gain et le mixage des vidéos YouTube. Elle n'entre pas dans les lecteurs déjà ouverts : il faut recharger Boum après l'installation.
- `src/lib/audius-find.js` : « Ce son est sur Audius ». Une recherche par titre après 4 s d'écoute, réponse gardée 30 jours (7 jours si rien). Le message revient à chaque visite et la pastille « Sur Audius, sans pub » reste dans le lecteur. Peu de tubes y sont : 5 titres sur 66 essayés. `sameTrack` est strict : compte de l'artiste, même titre, durée à 4 s près. À défaut, `sameCopy` accepte une copie identique mise en ligne par quelqu'un d'autre (demandé par le propriétaire) : artiste et titre dans le nom, même durée, aucun mot inconnu. Le message dit alors « Une copie de ce son… ». Ces copies s'écoutent, elles ne se téléchargent pas. Jamais de changement de version sans un geste.
- iPhone : une icône d'écran d'accueil tourne avec le moteur de Safari, jamais avec Brave. Depuis iOS 26, « Ouvrir comme app web » laisse choisir : éteint = Safari avec le passe-pubs, allumé = plein écran sans passe-pubs.
- Android : l'icône créée **depuis Brave** tourne dans Brave. Depuis Brave 1.101 (fin 2026), elle ouvre le site en plein écran (ticket brave-browser 59791) ; avant, la barre d'adresse pouvait rester (56133). Une icône créée depuis Chrome reste dans Chrome, avec les pubs. Pas encore essayé sur un vrai téléphone.

## Téléphone (test 3) : moins de pubs et aide simple
- Sur téléphone, `ensurePlayer` ouvre le lecteur officiel `youtube-nocookie.com` (`privateHost`). Mesuré le 23/12/2026 dans Chrome en mode téléphone, démarrages avec pub : iPhone 8 sur 30 au lieu de 27 sur 30, Android 13 sur 20 au lieu de 18 sur 20. Jamais essayé sur un vrai iPhone. S'il ne répond pas en 6 s (iPhone) ou 12 s (Android, où un appareil lent met 4 à 5 s à l'ouvrir), retour à `youtube.com`. L'ordinateur garde `youtube.com`.
- Avec le passe-pubs, son au bout de 6,7 s en moyenne au lieu de 8,6 s (10 titres), mais encore 12,8 et 15,8 s au pire. Sans passe-pubs, une pub longue peut dépasser 35 s : **aucune limite à 10 s n'est garantie**.
- Avant de donner l'extrait (27/12/2026) : second essai si la recherche échoue à cause du réseau, puis, sur téléphone, une autre vidéo déjà connue du titre (`ytAlt`) après deux échecs du lecteur. L'extrait propose « Réessayer » (`retryFull`).
- La clé de recherche de la famille est gardée sur l'appareil (`boum-family-key`, effacée à la déconnexion ou au retrait de la famille). Avant, un membre qui touchait un titre nouveau juste après l'ouverture n'avait que l'extrait.
- Android : le lecteur s'ouvre pendant la recherche d'un titre touché (`openMeanwhile`). Rien n'est préparé en plus.
- Mixage : sur Android, choisir un mix l'applique aux vidéos (`followMix`), sauf si l'interrupteur a été coupé à la main. Sur iPhone, cela reste un bouton : jamais vérifié sur un vrai appareil. La piste audio directe du téléphone ne peut pas être mixée.
- Survols et appuis : tout `:hover` décoratif va dans `@media (hover: hover) and (pointer: fine)`. Sinon, après avoir touché un titre, une ligne reste allumée sous le doigt pendant qu'on descend dans la liste.
- Dans Userscripts et Tampermonkey, `youtube-nocookie.com` doit être autorisé aussi, sinon le script ne démarre pas.
- `pagePrep` (bouton « Lire », page d'artiste) : une page ouverte 0,8 s prépare son premier titre, seulement si rien ne joue, hors mode éco et sans recherche YouTube. Mesuré avec de vraies pubs : 0,8 s d'attente si la page est ouverte depuis 8 s, 5,9 s après 3 s, 7,1 s sans préparation.
- Toucher « Lire » pendant la préparation la reprend (`reprise` dans `ytLoad`). Avant, un nettoyage la jetait dès que la file changeait.
- Sans passe-pubs, une pub de plus de 10 s fait rouvrir le titre dans un **lecteur neuf**, 3 fois au plus (`reopened`). Recharger le même lecteur ne sert à rien : YouTube y remet d'autres pubs. Mesuré sur 10 titres sans préparation : 5 s en moyenne, 16,4 s au pire. Sur 5 autres essais, un titre a encore dépassé 40 s (trois longues pubs de suite).
- À l'ouverture, le titre laissé en attente se prépare aussi sur téléphone (`prepCurrent(true)`), sauf en mode éco ou en économie de données.
- `src/components/help.jsx` : « Aide simple » (feuille `help`, ouverte depuis l'accueil et en haut des Réglages). Seulement les étapes de l'appareil utilisé, des mots de tous les jours, texte de 17 px et boutons de 52 px. Ne jamais y dire qu'un navigateur est obligatoire.

## iPhone : icône et passe-pubs
- iOS ne lance pas les extensions de Safari dans une app web ouverte en plein écran depuis l'écran d'accueil. Aucun code de la page ne peut le contourner.
- Test 2 retire donc le mode plein écran sur iPhone (`index.html`) pour que l'icône ouvre Safari. Depuis iOS 26, il faut aussi désactiver « Ouvrir comme app web » à l'ajout. `src/components/safari.jsx` guide l'utilisateur.

## Après une pub coupée
- Le script coupe la pub en 0,3 à 1,2 s, mais YouTube retient ensuite le morceau pendant la durée minimale de la pub : 4 à 5 s pour une pub que l'on peut ignorer, toute sa durée sinon (16,5 s mesurées, sans doute deux pubs). Mesuré le 23/12/2026 dans un vrai journal : couper la pub plus vite ne fait rien gagner. **Ne jamais recharger la vidéo pendant cette attente** : une nouvelle série de pubs repart (`held` dans `youtube.js`). Le seul moyen de ne pas attendre est de préparer le titre à l'avance.
- Titre connu mais « introuvable » (24/12/2026) : l'API de YouTube répond parfois zéro résultat à « artiste titre » alors que la vidéo existe (« Ninho Putana » : 0, « Ninho Putana clip officiel » : 10 ; `safeSearch`, `regionCode` et `videoEmbeddable` n'y changent rien). `searchVideos` lit alors la chaîne officielle de l'artiste, repérée par ses vidéos déjà connues (`channelVideos`, 1 unité par page de 50, nom exact ou même durée exigés), puis essaie « … clip officiel » et « titre - artiste audio ». Le journal note « introuvable ».
- `src/lib/queue-link.js` et `queue-handoff.jsx` : « Toute la file dans Brave » envoie jusqu’à 50 vidéos en un seul lien `watch_videos`. YouTube en fait une playlist, et le navigateur choisi enchaîne.
- `src/lib/lockscreen.js` : « Écouter écran verrouillé », uniquement des fichiers et de la musique libre. Seulement les titres de la personne : ne jamais compléter avec les tendances d'Audius, surtout du dubstep et de l'électro (refusé par le propriétaire). Sans titre à soi, elle choisit un style (`STYLES`).

- Écran « Arrière-plan » (`Background` dans `menus.jsx`) : un état, deux choix au plus, tout le reste dans « Autres options ». Ne pas y rajouter de texte visible.

## Mode économie d'énergie (téléphone)
- L'interface pèse peu : ce qui coûte, c'est **l'écran allumé** et **la vidéo YouTube décodée** alors qu'elle est cachée.
- `src/lib/night.js` et `src/components/night-screen.jsx` : écran noir après 30 s sans toucher (réglage « Écran noir pendant l’écoute »), ou tout de suite avec le bouton du lecteur éco. Le verrou d'écran (`wakeLock`) n'est demandé que pour un titre YouTube.
- Script 1.15 : le message `session` porte `eco`, et `smallVideo` demande du 144p au lecteur. Mesuré : 854×480 → 256×144, même piste sonore. La taille du lecteur ne change rien à la qualité envoyée. Sur ordinateur, la 1.14 suffit.
- En éco, pas de flou, d'ombre ni d'animation (fin de `player.css`).
- `artSize` (`ui.jsx`) choisit la taille des pochettes Deezer. Ne pas afficher `t.artwork` (1000 px) directement dans une vignette.

## Règles non négociables
- **Une seule clé YouTube Data API.** Pas de rotation de plusieurs clés pour contourner le quota.
- Ne jamais écrire de clé, de mot de passe ou de jeton dans le code ou dans un commit au-delà de ce qui existe déjà dans `src/config.js`.
- Ne pas modifier les réglages synchronisés d'un utilisateur (lecture auto, avatar…) pour faire un test.

## Tests
- `node --test tests/` a besoin d'un navigateur. Avec le Chrome installé : variable `CHROMIUM_PATH` vers `chrome.exe`, et `BOUM_TEST_PORT=5199` si le port 5173 est pris. Lancer `node scripts/zip-ext.mjs` avant si `extension/` a changé.
- « Extrait expiré, renouvellement Deezer… » échouait déjà avant la version 1.14 du script.

## Habitudes
- Commits en français. Il faut tester dans le navigateur avant de publier : `npm run dev`, et pour les essais le volume de Boum à 0.
- Sur iPhone, Safari impose un premier toucher pour lancer le son et ne lit pas une vidéo cachée « au hasard ». Il faut tester les deux plateformes quand on touche à la lecture.
