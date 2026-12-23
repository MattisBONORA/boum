import { effect } from '@preact/signals'
import { isBrave } from './brave.js'
import { ytAd } from './youtube.js'
import { toast } from '../components/toast.js'

// Un lecteur YouTube ouvert avant que Brave ait chargé ses listes de blocage garde ses pubs,
// même quand les listes arrivent ensuite. Boum réutilise ses lecteurs : seul un rechargement
// de la page les remplace. Mesuré le 23/12/2026, juste après une installation de Brave.
let told = false
effect(() => {
  if (told || !isBrave.value || !ytAd.value) return
  told = true
  toast('Brave a laissé passer une pub', { icon: 'warning', ms: 12000, action: { label: 'Recharger Boum', run: () => location.reload() } })
})
