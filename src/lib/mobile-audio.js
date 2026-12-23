import { signal } from '@preact/signals'
import { isHandheld } from './util.js'

export const energySaver = signal(false)
export const backgroundAudio = signal(false)
export const canUseCombined = () => backgroundAudio.value && !energySaver.value && !navigator.connection?.saveData
if (isHandheld()) {
  try { backgroundAudio.value = localStorage.getItem('boum-background-audio') === '1' } catch {}
}

// Liens de lecture éphémères. Ni la base locale, ni la synchro, ni le journal
// ne doivent recevoir ces URL. Le MP4 avec son est réservé à la priorité arrière-plan.
const tracks = new Map()
const failed = new Map()
const revision = signal(0)

export function directAudio(id) {
  revision.value
  const item = tracks.get(id)
  return item && item.expires > Date.now() && (!item.combined || canUseCombined()) ? item.url : null
}

export function forgetAudio(id) {
  tracks.delete(id)
  failed.set(id, Date.now() + 10 * 60000)
  if (failed.size > 20) failed.delete(failed.keys().next().value)
  revision.value++
}

export function acceptAudio(id, url, mime) {
  if (!id || failed.get(id) > Date.now() || typeof url !== 'string' || typeof mime !== 'string') return false
  let u
  try { u = new URL(url) } catch { return false }
  const combined = canUseCombined() && /^video\/mp4;.*\bmp4a\.40\./i.test(mime)
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.googlevideo.com') || u.pathname !== '/videoplayback' ||
      u.port || u.username || u.password || (!combined && !/^audio\/(mp4|webm)(;|$)/.test(mime))) return false
  const expires = Math.min(Number(u.searchParams.get('expire')) * 1000 - 60000, Date.now() + 15 * 60000)
  if (!(expires > Date.now()) || !document.createElement('audio').canPlayType(mime)) return false
  if (directAudio(id) === url) return false
  tracks.set(id, { url, expires, combined })
  if (tracks.size > 5) tracks.delete(tracks.keys().next().value)
  revision.value++
  return true
}
