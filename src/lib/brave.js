import { signal } from '@preact/signals'
import { isStandalone } from './util.js'

// Test 3 : Boum installé comme une application depuis Brave, sur ordinateur ou Android.
// Brave retire lui-même les pubs du lecteur YouTube, donc le passe-pubs n'est pas nécessaire.
// Vérifié le 23/12/2026 sur Windows, dans une fenêtre d'application : aucune pub prévue par YouTube
// sur 4 titres, contre une par titre dans Chrome.
export const isBrave = signal(!!navigator.brave)
navigator.brave?.isBrave?.().then((yes) => { isBrave.value = !!yes }, () => {})

// Le navigateur propose l'installation une seule fois, au chargement : on garde sa proposition
// pour le bouton « Installer ».
export const installer = signal(null)
export const installed = signal(isStandalone())
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer.value = e })
addEventListener('appinstalled', () => { installer.value = null; installed.value = true })
export async function install() {
  const ask = installer.value
  if (!ask) return false
  installer.value = null
  ask.prompt()
  return (await ask.userChoice).outcome === 'accepted'
}
