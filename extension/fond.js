// Boum · passe-pubs : tâche de fond.
// Seul rôle : recharger l'extension quand Boum le demande (après une mise à jour de ses fichiers),
// pour ne pas avoir à repasser par la page des extensions de Chrome.
chrome.runtime.onMessage.addListener((m) => {
  if (m === 'reload') chrome.runtime.reload()
})
