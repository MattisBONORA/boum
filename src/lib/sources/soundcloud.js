import { signal } from '@preact/signals'

export function publicLink(text) {
  const match = text.match(/(?:^|\s)((?:https?:\/\/)?(?:(?:www|m|on)\.)?soundcloud\.com\/[^\s]+)/i)
  if (!match) return null
  try {
    const url = new URL(/^http/i.test(match[1]) ? match[1] : 'https://' + match[1])
    const short = url.hostname === 'on.soundcloud.com'
    if (url.port || url.searchParams.has('secret_token') || !(short ? /^\/[\w-]+\/?$/ : /^\/[\w-]+\/[\w-]+\/?$/).test(url.pathname)) return null
    return 'https://' + (short ? 'on.' : '') + 'soundcloud.com' + url.pathname.replace(/\/$/, '')
  } catch { return null }
}

export async function resolveSoundCloud(link) {
  const url = publicLink(link)
  if (!url) throw new Error('Colle le lien public d’un morceau SoundCloud.')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10000)
  try {
    const r = await fetch('https://soundcloud.com/oembed?' + new URLSearchParams({ format: 'json', url }), { signal: ctrl.signal })
    if (!r.ok) throw new Error()
    const d = await r.json()
    // Lire uniquement l’identifiant public. Ne jamais injecter le HTML oEmbed.
    const src = d.html?.match(/\bsrc=["']([^"']+)["']/i)?.[1]
    const widget = new URL(src?.replaceAll('&amp;', '&'))
    const resource = widget.searchParams.get('url')
    const id = resource?.match(/^https?:\/\/api\.soundcloud\.com\/tracks\/(\d+)\/?$/)?.[1]
    if (widget.origin !== 'https://w.soundcloud.com' || !id || !d.title) throw new Error()
    const artist = d.author_name || 'SoundCloud'
    const suffix = ' by ' + artist
    return {
      id: 'sc:' + id, src: 'soundcloud', link: url, artist,
      title: d.title.endsWith(suffix) ? d.title.slice(0, -suffix.length) : d.title,
      artwork: /^https:\/\/[\w-]+\.sndcdn\.com\//.test(d.thumbnail_url) ? d.thumbnail_url : ''
    }
  } catch {
    throw new Error('Titre indisponible. Essaie le lien public complet du morceau, hors playlist.')
  } finally { clearTimeout(timer) }
}

export const scMessage = signal('')
let sdk, active
function widgetAPI() {
  if (window.SC?.Widget) return Promise.resolve(window.SC.Widget)
  return sdk ||= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://w.soundcloud.com/player/api.js'
    const fail = () => { sdk = null; script.remove(); reject(new Error('SoundCloud inaccessible')) }
    script.onload = () => window.SC?.Widget ? resolve(window.SC.Widget) : fail()
    script.onerror = fail
    document.head.appendChild(script)
  })
}

export function stopSoundCloud() {
  scMessage.value = ''
  if (!active) return
  const old = active
  active = null
  clearTimeout(old.timeout)
  for (const event of old.events) old.widget.unbind(event)
  old.frame?.remove()
}

export function scCommand(method, arg) {
  if (active?.ready) active.widget[method](arg)
}

export async function startSoundCloud(track, start, callbacks) {
  stopSoundCloud()
  const session = active = { events: [], ready: false }
  const fail = () => {
    if (session !== active) return
    stopSoundCloud()
    scMessage.value = 'Lecture SoundCloud indisponible. Réessaie ou ouvre le lien sur SoundCloud.'
    callbacks.error()
  }
  session.timeout = setTimeout(fail, 22000)
  try {
    const id = track.id.match(/^sc:(\d+)$/)?.[1]
    if (!id) throw new Error()
    const Widget = await widgetAPI()
    if (session !== active) return
    const frame = session.frame = document.createElement('iframe')
    frame.title = 'SoundCloud · ' + track.title
    frame.allow = 'autoplay; encrypted-media'
    frame.src = 'https://w.soundcloud.com/player/?' + new URLSearchParams({
      url: 'https://api.soundcloud.com/tracks/' + id, auto_play: 'false',
      show_comments: 'false', show_related: 'false', visual: 'false'
    })
    document.getElementById('soundcloud-player').appendChild(frame)
    const widget = session.widget = Widget(frame)
    function bind(name, fn) {
      const event = Widget.Events[name]
      widget.bind(event, data => { if (session === active) fn(data) })
      session.events.push(event)
    }
    bind('ERROR', fail)
    bind('PLAY', () => { scMessage.value = ''; callbacks.play() })
    bind('PAUSE', callbacks.pause)
    bind('FINISH', callbacks.end)
    bind('PLAY_PROGRESS', e => callbacks.time(e.currentPosition / 1000))
    bind('SEEK', e => callbacks.time(e.currentPosition / 1000))
    bind('READY', () => {
      clearTimeout(session.timeout)
      session.ready = true
      widget.setVolume(Math.round(callbacks.volume() * 100))
      widget.getDuration(ms => { if (active === session && ms > 0) callbacks.duration(ms / 1000) })
      if (start) widget.seekTo(Math.round(start * 1000))
      scMessage.value = 'Si nécessaire, touche Lecture dans le lecteur SoundCloud.'
      callbacks.ready()
      widget.play()
    })
  } catch { fail() }
}
