// Catégories en plus des genres Deezer : ambiances, époques, styles du monde, occasions.
// Chaque catégorie ouvre une page avec des playlists et des titres trouvés sur Deezer.
const C = (id, label, q, c1, c2) => ({ id, label, q, c: [c1, c2] })
export const CATEGORY_GROUPS = [
  { title: 'Ambiances', items: [
    C('chill', 'Chill', 'chill', '#5ee7ff', '#1d5d9b'),
    C('soiree', 'Soirée', 'soirée hits', '#ff4fa3', '#6a1b9a'),
    C('sport', 'Sport', 'workout motivation', '#ff6b3d', '#c81d4e'),
    C('love', 'Amour', 'chansons d amour', '#ff7ac6', '#a3245f'),
    C('roadtrip', 'Road trip', 'road trip', '#ffb340', '#a4560c'),
    C('focus', 'Concentration', 'focus study', '#9b87ff', '#3a2a9e'),
    C('sommeil', 'Sommeil', 'sleep relax', '#4b5bd6', '#141a52'),
    C('triste', 'Mélancolie', 'chansons tristes', '#7d8ca3', '#2c3446'),
    C('feelgood', 'Bonne humeur', 'feel good', '#ffd24d', '#d77b00'),
    C('karaoke', 'À chanter fort', 'karaoké hits', '#30d39b', '#126b52'),
    C('noel', 'Noël', 'chansons de noël', '#e23b3b', '#1d6b35'),
    C('enfants', 'Enfants', 'chansons enfants', '#8be04e', '#2f8f2f')
  ] },
  { title: 'Époques', items: [
    C('60s', 'Années 60', 'années 60', '#d4a373', '#6b4226'),
    C('70s', 'Années 70', 'années 70 disco', '#ff8a5c', '#9c3d1e'),
    C('80s', 'Années 80', 'années 80', '#ff4fa3', '#6a1b9a'),
    C('90s', 'Années 90', 'années 90', '#9b87ff', '#3a2a9e'),
    C('2000s', 'Années 2000', 'années 2000', '#3d9bff', '#14457f'),
    C('2010s', 'Années 2010', 'années 2010', '#30d39b', '#126b52'),
    C('2020s', 'Années 2020', 'hits 2020s', '#c084fc', '#5b21b6'),
    C('classiques-fr', 'Chanson française', 'chanson française classiques', '#ff8a5c', '#7a2b16')
  ] },
  { title: 'Styles', items: [
    C('rapfr', 'Rap FR', 'rap français', '#ffb340', '#a4560c'),
    C('rapus', 'Rap US', 'hip hop us', '#5b7cff', '#1e2f8f'),
    C('drill', 'Drill', 'drill', '#6c757d', '#1f2326'),
    C('rnb', 'R&B', 'rnb', '#c084fc', '#5b21b6'),
    C('afro', 'Afro', 'afrobeats', '#ffcc33', '#b35c00'),
    C('amapiano', 'Amapiano', 'amapiano', '#ff9f43', '#8a3b00'),
    C('rai', 'Raï', 'raï', '#e8a33d', '#7b3f00'),
    C('zouk', 'Zouk & Kompa', 'zouk kompa', '#2ec4b6', '#0b6e66'),
    C('reggaeton', 'Reggaeton', 'reggaeton', '#ff5e5b', '#8a1f3d'),
    C('latino', 'Latino', 'latino hits', '#ff8a5c', '#a3245f'),
    C('kpop', 'K-pop', 'k-pop', '#ff7ac6', '#6a1b9a'),
    C('reggae', 'Reggae', 'reggae', '#3bb273', '#c9a227'),
    C('rock', 'Rock', 'rock classics', '#8e8e93', '#2c2c2e'),
    C('rockfr', 'Rock français', 'rock français', '#a0a0a8', '#3a2a2a'),
    C('metal', 'Métal', 'metal', '#585858', '#111111'),
    C('electro', 'Électro', 'electro', '#5ee7ff', '#1d5d9b'),
    C('house', 'House', 'house music', '#7b5cff', '#2a1a6e'),
    C('techno', 'Techno', 'techno', '#4a4a6a', '#0d0d1a'),
    C('lofi', 'Lo-fi', 'lofi', '#b39ddb', '#4a3f6b'),
    C('jazz', 'Jazz', 'jazz', '#c8a165', '#4b3621'),
    C('soul', 'Soul & Funk', 'soul funk', '#e07a5f', '#6d2e1f'),
    C('classique', 'Classique', 'musique classique', '#cfc6b8', '#5a5146'),
    C('country', 'Country', 'country', '#d9a05b', '#6b4423'),
    C('gospel', 'Gospel', 'gospel', '#f6d365', '#8c6d1f'),
    C('bo', 'Musiques de films', 'bande originale film', '#4dd0c4', '#0f4c5c'),
    C('disney', 'Disney', 'disney', '#5b8cff', '#2a3f8f'),
    C('jeux', 'Jeux vidéo', 'video game music', '#8be04e', '#2a5a12'),
    C('acoustique', 'Acoustique', 'acoustic covers', '#d4b483', '#6b5030')
  ] }
]
export const ALL_CATEGORIES = CATEGORY_GROUPS.flatMap((g) => g.items)
export const categoryById = (id) => ALL_CATEGORIES.find((c) => c.id === id)
