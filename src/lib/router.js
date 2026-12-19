import { signal } from '@preact/signals'

function parse() {
  const h = location.hash.replace(/^#\/?/, '')
  const [path, q = ''] = h.split('?')
  const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p) } catch { return p } })
  return { name: parts[0] || 'home', params: parts.slice(1), query: Object.fromEntries(new URLSearchParams(q)), key: h || 'home' }
}

export const route = signal(parse())

const scrolls = new Map()
let scroller = null
export const setScroller = (el) => { scroller = el }

addEventListener('hashchange', () => {
  if (scroller) scrolls.set(route.value.key, scroller.scrollTop)
  route.value = parse()
  requestAnimationFrame(() => { if (scroller) scroller.scrollTop = scrolls.get(route.value.key) || 0 })
})

// Chemin encodé morceau par morceau ; la partie « ?… » est laissée telle quelle (déjà encodée par
// l'appelant). Avant, elle était encodée une 2e fois : un espace tapé dans la recherche devenait
// « %20 », puis « %2520 »… à chaque frappe.
export const href = (path) => {
  const i = path.indexOf('?')
  const p = i < 0 ? path : path.slice(0, i)
  return '#/' + p.split('/').map((s) => encodeURIComponent(s)).join('/') + (i < 0 ? '' : path.slice(i))
}
export const go = (path) => { location.hash = href(path) }
export const replace = (path) => { history.replaceState(null, '', href(path)); route.value = parse() }
export const back = () => (history.length > 1 ? history.back() : go(''))
