// Profils de cet appareil : chaque personne de la famille garde son compte connecté, et on passe
// de l'un à l'autre en un toucher (sans retaper de mot de passe). Chaque profil a sa propre
// bibliothèque locale (sa base sur l'appareil) et sa propre session Firebase.
const PKEY = 'boum-profiles'
const AKEY = 'boum-active'

export const activeApp = () => localStorage.getItem(AKEY) || ''
export const profileList = () => { try { return JSON.parse(localStorage.getItem(PKEY) || '[]') } catch { return [] } }

export function rememberProfile(p) {
  const list = profileList().filter((x) => x.app !== p.app)
  const old = profileList().find((x) => x.app === p.app) || {}
  list.push({ ...old, ...p })
  localStorage.setItem(PKEY, JSON.stringify(list))
}
export function forgetProfile(app) {
  localStorage.setItem(PKEY, JSON.stringify(profileList().filter((x) => x.app !== app)))
}
export function switchProfile(app) {
  if (app) localStorage.setItem(AKEY, app); else localStorage.removeItem(AKEY)
  location.reload()
}
// Nouveau profil : une session vierge, qui s'ouvre sur l'écran de connexion.
export const addProfile = () => switchProfile('p' + Date.now().toString(36))

// Petits avatars au choix (émojis : rien à télécharger, ils suivent le compte via les réglages).
export const AVATARS = ['🎧', '🎸', '🎹', '🥁', '🎤', '🎷', '🎺', '🎻', '🦊', '🐱', '🐶', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄', '🐝', '🐧', '🦉', '🌙', '⭐', '🔥', '🌈', '🌸', '🍀', '🍕', '🍩', '⚽', '🏀', '🚀', '👾', '🎮', '👑', '😎', '🤠']
