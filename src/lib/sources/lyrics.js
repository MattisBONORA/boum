// Paroles (synchronisées quand c'est possible) via LRCLIB, base libre et gratuite.
const cache = new Map()

export function parseLRC(lrc) {
  const out = []
  for (const line of lrc.split('\n')) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (!tags.length) continue
    const text = line.replace(/\[[^\]]*\]/g, '').trim()
    for (const m of tags) out.push({ t: +m[1] * 60 + +m[2], text })
  }
  return out.sort((a, b) => a.t - b.t)
}

export async function getLyrics(t) {
  const k = t.id
  if (cache.has(k)) return cache.get(k)
  const p = new URLSearchParams({ artist_name: t.artist.split(/,| feat/i)[0], track_name: t.title })
  if (t.album) p.set('album_name', t.album)
  if (t.duration) p.set('duration', Math.round(t.duration))
  let data = null
  try {
    let r = await fetch('https://lrclib.net/api/get?' + p)
    if (r.ok) data = await r.json()
    if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
      r = await fetch('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: t.title, artist_name: t.artist.split(/,| feat/i)[0] }))
      const arr = r.ok ? await r.json() : []
      data = arr.find((x) => x.syncedLyrics) || arr.find((x) => x.plainLyrics) || null
    }
  } catch { data = null }
  const res = data
    ? { synced: data.syncedLyrics ? parseLRC(data.syncedLyrics) : null, plain: data.plainLyrics || null, instrumental: data.instrumental }
    : null
  cache.set(k, res)
  return res
}
