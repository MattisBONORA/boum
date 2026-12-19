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

export const href = (path) => '#/' + path.split('/').map((p) => encodeURIComponent(p)).join('/').replace(/%3F/g, '?').replace(/%3D/g, '=').replace(/%26/g, '&')
export const go = (path) => { location.hash = href(path) }
export const replace = (path) => { history.replaceState(null, '', href(path)); route.value = parse() }
export const back = () => (history.length > 1 ? history.back() : go(''))
