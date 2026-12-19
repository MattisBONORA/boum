# Boum · passe-pubs (extension pour ordinateur)

Passe toute seule les pubs YouTube dans Boum : elle avance chaque pub jusqu'à sa fin, en une seconde
environ, même celles de 20 minutes.

- Elle avance par petits sauts dans ce que YouTube a déjà chargé (un seul grand saut à la fin
  bloquait parfois le lecteur jusqu'à 15 secondes).
- Pour une pub très longue, elle fait d'abord un grand saut à 20 secondes de la fin.
- Elle ne clique pas sur « Ignorer » : YouTube ne compte que les vrais clics de souris.

Elle ne fait rien sur les autres sites (pas même sur youtube.com).
Elle ne marche que sur ordinateur (Chrome, Edge ou Brave), pas sur iPhone.

## Installer (une seule fois, 1 minute)

1. Dans Chrome, ouvre la page `chrome://extensions` (dans Brave : `brave://extensions`).
2. En haut à droite, active **Mode développeur**.
3. Clique sur **Charger l'extension non empaquetée**.
4. Choisis ce dossier (celui qui contient `manifest.json`).
5. Recharge Boum. Dans **Réglages → Lecture**, la ligne « Extension passe-pubs » doit dire « Active » (suivi du numéro de version).

Ne supprime pas ce dossier : Chrome lit l'extension directement dedans.

## Mises à jour

Depuis la version 1.1, Boum peut recharger l'extension tout seul quand ses fichiers changent :
plus besoin de repasser par la page des extensions. (Pour passer de la 1.0 à la 1.1, il faut
la recharger une fois à la main : bouton ↻ sur sa carte dans `chrome://extensions`.)

## À savoir

YouTube interdit de passer les pubs dans ses conditions d'utilisation et change parfois son lecteur :
si elle cesse de marcher un jour, Boum continue de cacher et couper les pubs comme avant.
