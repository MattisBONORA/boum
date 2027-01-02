import { signal } from '@preact/signals'

// Réseau présent ou non, d'après le navigateur. « true » ne garantit pas qu'Internet répond.
export const online = signal(navigator.onLine)
const update = () => { online.value = navigator.onLine }
addEventListener('online', update)
addEventListener('offline', update)
