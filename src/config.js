// Réglages globaux de l'app. Le nom se change ici (et dans index.html / vite.config.js).
export const APP_NAME = 'Boum'

// Clé YouTube Data API v3 (gratuite) : permet la lecture intégrale de n'importe quel titre.
// Peut aussi être collée dans Réglages → Lecture intégrale.
export const YT_KEY = ''

// Projet Firebase (compte + synchronisation iPhone/ordinateur). Vide = tout reste en local.
export const FIREBASE = {
  apiKey: 'AIzaSyBeZD_3qqDLj4OwHomDiHujTNJ8tmFGiHM',
  authDomain: 'boum-musique.firebaseapp.com',
  projectId: 'boum-musique',
  appId: '1:598293603303:web:58548c43eec3ad5e6c1342'
}
// Exemple :
// export const FIREBASE = { apiKey: '...', authDomain: '....firebaseapp.com', projectId: '...', appId: '...' }

export const ACCENTS = [
  { name: 'Boum', value: '#ff6b3d' },
  { name: 'Corail', value: '#ff4d5e' },
  { name: 'Rose', value: '#ff4fa3' },
  { name: 'Violet', value: '#9b87ff' },
  { name: 'Bleu', value: '#3d9bff' },
  { name: 'Menthe', value: '#30d39b' },
  { name: 'Ambre', value: '#ffb340' }
]
