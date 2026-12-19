// Calculs du Récap et des statistiques à partir de l'historique d'écoute.

export const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
export const MONTHS_S = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
export const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']
export const DAYS_S = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

export const mainArtist = (a = '') => (String(a).split(/,| feat\.?| ft\.| & | x | et /i)[0] || '').trim() || 'Artiste inconnu'

const pad = (n) => String(n).padStart(2, '0')
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const dayNum = (k) => { const [y, m, d] = k.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000) }
const argmax = (arr) => arr.reduce((best, v, i) => (v > arr[best] ? i : best), 0)

export const yearRange = (y) => ({ from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime() })

export function periodRange(kind) {
  const now = Date.now()
  const to = now + 60e3
  if (kind === '7') return { from: now - 7 * 86400000, to }
  if (kind === '30') return { from: now - 30 * 86400000, to }
  if (kind === 'year') return { from: new Date(new Date().getFullYear(), 0, 1).getTime(), to }
  return { from: 0, to }
}

export function momentOf(h) {
  if (h >= 5 && h < 11) return 'le matin'
  if (h >= 11 && h < 14) return 'à midi'
  if (h >= 14 && h < 18) return 'l’après-midi'
  if (h >= 18 && h < 22) return 'en soirée'
  return 'la nuit'
}

export function teamOf(h) {
  if (h >= 5 && h < 11) return 'Team matin'
  if (h >= 11 && h < 14) return 'Team pause déj'
  if (h >= 14 && h < 18) return 'Team après-midi'
  if (h >= 18 && h < 22) return 'Team soirée'
  return 'Team nuit blanche'
}

export function compute(allPlays, tracksMap, { from, to }, btGames = []) {
  const ps = allPlays.filter((p) => p.ts >= from && p.ts < to)
  let totalMs = 0
  const byTrack = new Map(), byArtist = new Map(), byGenre = new Map()
  const hours = Array(24).fill(0), week = Array(7).fill(0), months = Array(12).fill(0)
  const days = new Map()
  const tByHour = Array.from({ length: 24 }, () => new Map()), tByMonth = Array.from({ length: 12 }, () => new Map()), tByDay = new Map()
  for (const p of ps) {
    const ms = p.ms || 0
    totalMs += ms
    const d = new Date(p.ts)
    hours[d.getHours()] += ms
    week[(d.getDay() + 6) % 7] += ms
    months[d.getMonth()] += ms
    const k = dayKey(d)
    days.set(k, (days.get(k) || 0) + ms)
    const t = tracksMap[p.t]
    if (!t) continue
    let bt = byTrack.get(t.id)
    if (!bt) byTrack.set(t.id, (bt = { track: t, ms: 0, n: 0 }))
    bt.ms += ms; bt.n++
    { const h = d.getHours(), m = d.getMonth(), dk = dayKey(d) + '|' + t.id
      tByHour[h].set(t.id, (tByHour[h].get(t.id) || 0) + 1)
      tByMonth[m].set(t.id, (tByMonth[m].get(t.id) || 0) + 1)
      tByDay.set(dk, (tByDay.get(dk) || 0) + 1) }
    const an = mainArtist(t.artist)
    const ak = an.toLowerCase()
    let ba = byArtist.get(ak)
    if (!ba) byArtist.set(ak, (ba = { key: ak, name: an, artistId: t.artistId, picture: t.artistPicture || '', artwork: t.artwork || '', ms: 0, n: 0, tracks: new Set() }))
    ba.ms += ms; ba.n++; ba.tracks.add(t.id)
    if (!ba.picture && t.artistPicture) ba.picture = t.artistPicture
    if (!ba.artistId && t.artistId) ba.artistId = t.artistId
    if (!ba.artwork && t.artwork) ba.artwork = t.artwork
    if (t.genre) byGenre.set(t.genre, (byGenre.get(t.genre) || 0) + ms)
  }
  const topTracks = [...byTrack.values()].sort((a, b) => b.n - a.n || b.ms - a.ms)
  const topArtists = [...byArtist.values()].sort((a, b) => b.ms - a.ms || b.n - a.n)
  const gTotal = [...byGenre.values()].reduce((s, v) => s + v, 0) || 1
  const genres = [...byGenre.entries()].sort((a, b) => b[1] - a[1]).map(([name, ms]) => ({ name, ms, share: ms / gTotal }))

  // séries de jours consécutifs
  const dayNums = [...days.keys()].map(dayNum).sort((a, b) => a - b)
  let longest = 0, run = 0, prev = null
  for (const n of dayNums) { run = prev != null && n === prev + 1 ? run + 1 : 1; longest = Math.max(longest, run); prev = n }
  const set = new Set(dayNums)
  let current = 0
  let cur = dayNum(dayKey(new Date()))
  if (!set.has(cur)) cur--
  while (set.has(cur)) { current++; cur-- }

  // découvertes : artistes jamais écoutés avant la période
  const firstSeen = new Map()
  for (const p of allPlays) {
    const t = tracksMap[p.t]
    if (!t) continue
    const k = mainArtist(t.artist).toLowerCase()
    if (!firstSeen.has(k) || p.ts < firstSeen.get(k)) firstSeen.set(k, p.ts)
  }
  const newArtists = topArtists.filter((a) => (firstSeen.get(a.key) ?? 0) >= from).length
  const firstPlay = ps.length ? ps.reduce((a, b) => (b.ts < a.ts ? b : a)) : null

  const nightMs = [22, 23, 0, 1, 2, 3, 4].reduce((s, h) => s + hours[h], 0)
  const morningMs = [5, 6, 7, 8, 9].reduce((s, h) => s + hours[h], 0)
  const games = btGames.filter((g) => g.ts >= from && g.ts < to)

  const d = {
    count: ps.length,
    minutes: Math.round(totalMs / 60000),
    totalMs,
    topTracks,
    topArtists,
    genres,
    hours, week, months,
    peakHour: argmax(hours),
    peakDay: argmax(week),
    peakMonth: argmax(months),
    activeDays: days.size,
    longest, current,
    distinctArtists: byArtist.size,
    distinctTracks: byTrack.size,
    newArtists,
    firstTrack: firstPlay ? tracksMap[firstPlay.t] : null,
    firstDate: firstPlay ? firstPlay.ts : null,
    nightShare: totalMs ? nightMs / totalMs : 0,
    morningShare: totalMs ? morningMs / totalMs : 0,
    topArtistShare: totalMs && topArtists[0] ? topArtists[0].ms / totalMs : 0,
    games: {
      n: games.length,
      best: games.reduce((m, g) => Math.max(m, g.score || 0), 0),
      correct: games.reduce((s, g) => s + (g.correct || 0), 0),
      total: games.reduce((s, g) => s + (g.total || 0), 0)
    }
  }
  const best = (m) => { let k = null, v = 0; for (const [a, b] of m) if (b > v) { k = a; v = b } return k ? tracksMap[k] : null }
  d.hourTrack = best(tByHour[d.peakHour])
  d.monthTrack = best(tByMonth[d.peakMonth])
  let rec = null, recN = 0, recDay = ''
  for (const [k, n] of tByDay) if (n > recN) { recN = n; const [day, id] = k.split('|'); rec = tracksMap[id]; recDay = day }
  d.dayRecord = rec && recN >= 3 ? { track: rec, n: recN, day: recDay } : null
  d.avgPerDay = d.activeDays ? Math.round(d.minutes / d.activeDays) : 0
  d.personality = personality(d)
  return d
}

const PERSONAS = {
  marathon: { id: 'marathon', name: 'Le Marathonien', icon: 'headphones-fill', text: 'Chez toi, la musique ne s’arrête jamais vraiment. Tes écouteurs ont bien mérité des vacances.' },
  night: { id: 'night', name: 'Le Noctambule', icon: 'moon', text: 'Quand la ville dort, toi tu montes le son. Tes meilleures sessions commencent après 22 h.' },
  morning: { id: 'morning', name: 'Le Lève-tôt', icon: 'sun', text: 'Ta journée démarre en musique, avant même le premier café. Le réveil, c’est toi qui le règles.' },
  looper: { id: 'looper', name: 'Le Boucleur', icon: 'repeat-once', text: 'Quand un titre te plaît, tu le passes en boucle. Encore. Et encore. Et… encore.' },
  loyal: { id: 'loyal', name: 'Le Fidèle', icon: 'heart-fill', text: '' },
  eclectic: { id: 'eclectic', name: 'L’Éclectique', icon: 'shuffle-angular', text: 'Rap, rock, électro, variété… Pour toi, les genres musicaux sont de simples suggestions.' },
  explorer: { id: 'explorer', name: 'L’Explorateur', icon: 'globe-simple', text: 'Toujours en quête du prochain son. Tu ne restes jamais longtemps au même endroit.' },
  melomane: { id: 'melomane', name: 'Le Mélomane', icon: 'music-notes-fill', text: 'Un équilibre parfait entre valeurs sûres et belles découvertes. Tu sais ce que tu aimes.' }
}

export function personality(d) {
  const perDay = d.activeDays ? d.minutes / d.activeDays : 0
  const top = d.topArtists[0]
  const topTrack = d.topTracks[0]
  let p = PERSONAS.melomane
  if (d.minutes >= 15000 || (perDay >= 150 && d.activeDays >= 20)) p = PERSONAS.marathon
  else if (d.nightShare >= 0.33) p = PERSONAS.night
  else if (d.morningShare >= 0.33) p = PERSONAS.morning
  else if (topTrack && topTrack.n >= Math.max(25, d.count * 0.08)) p = PERSONAS.looper
  else if (d.topArtistShare >= 0.22 && top) p = { ...PERSONAS.loyal, text: `${top.name} peut compter sur toi : une loyauté à toute épreuve, du premier au dernier jour.` }
  else if (d.genres.length >= 6 && (d.genres[0]?.share || 1) < 0.3) p = PERSONAS.eclectic
  else if (d.distinctArtists >= 25 && d.distinctArtists / Math.max(1, d.count) >= 0.45) p = PERSONAS.explorer
  const traits = [
    `${d.distinctArtists} artiste${d.distinctArtists > 1 ? 's' : ''}`,
    teamOf(d.peakHour),
    d.genres[0] ? `Accro au ${d.genres[0].name}` : `${d.activeDays} jours d’écoute`
  ]
  return { ...p, traits }
}

export function funComparison(minutes) {
  const days = minutes / 1440
  if (days >= 1.5) return `Soit ${days.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} jours entiers de musique, sans pause.`
  const hours = minutes / 60
  if (hours >= 4) return `Soit ${Math.round(hours)} heures : l’équivalent de ${Math.max(1, Math.round(hours / 2))} trajets Paris–Lyon en TGV.`
  return `Soit ${Math.max(1, Math.round(minutes / 3.5))} titres de 3 min 30 d’affilée. Et ce n’est qu’un début.`
}
