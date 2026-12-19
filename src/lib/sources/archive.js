// Internet Archive : des millions d'enregistrements libres (concerts, labels indépendants,
// vieux disques…), complets et téléchargeables. On ne garde que ceux sous licence Creative
// Commons ou dans le domaine public. Pas de clé à demander.
const API = 'https://archive.org'
const LICENSED = '(licenseurl:*creativecommons* OR licenseurl:*publicdomain*)'

async function get(path, params = {}) {
  const u = new URL(API + path)
  for (const [k, v] of Object.entries(params)) [].concat(v).forEach((x) => u.searchParams.append(k, x))
  const r = await fetch(u)
  if (!r.ok) throw new Error('Internet Archive ne répond pas')
  return r.json()
}

// Caractères spéciaux de la recherche (Lucene) neutralisés.
const esc = (q) => q.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').trim()
const first = (x) => (Array.isArray(x) ? x[0] : x) || ''

// "3:45", "225.3" → secondes
function seconds(s) {
  if (!s) return 0
  if (String(s).includes(':')) return String(s).split(':').reduce((a, b) => a * 60 + (+b || 0), 0)
  return Math.round(+s) || 0
}

// Titres souvent écrits « 01 -- Artiste - Titre » : on enlève le numéro, et l'artiste quand il
// est déjà connu (ou quand l'album est une compilation « artistes divers »).
const VARIOUS = /^(vari(os|ous|é|e)s?( (autores|artists|artistes))?|v\.?\s?a\.?|divers|compilation)$/i
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
function cleanTitle(raw, artist, track) {
  let t = String(raw || '').replace(/_/g, ' ').trim()
  // Numéro de piste devant : « 01 -- », « 3. », « 07 » ; un titre comme « 99 Problems » reste intact.
  const lead = t.match(/^\d{1,3}\s*(?:--|-|\.|\))\s*(.+)$/) || t.match(/^0\d\s+(.+)$/)
  const bare = t.match(/^(\d{1,3})\s+(.+)$/)
  if (lead) t = lead[1].trim()
  else if (bare && track && parseInt(track) === +bare[1]) t = bare[2].trim()
  let a = artist
  const m = t.match(/^(.+?)\s+-{1,2}\s+(.+)$/)
  if (m) {
    const head = m[1].trim()
    if (!a || VARIOUS.test(a) || plain(head) === plain(a)) { a = head; t = m[2].trim() }
  }
  return { title: t, artist: a }
}

const enc = (name) => name.split('/').map(encodeURIComponent).join('/')
// Identifiant d'un titre : ia:<élément>/<fichier>
const split = (id) => {
  const s = id.replace(/^ia:/, '')
  const i = s.indexOf('/')
  return [s.slice(0, i), s.slice(i + 1)]
}
export function streamUrl(id) {
  const [item, file] = split(id)
  return `${API}/download/${item}/${enc(file)}`
}

// Les titres MP3 d'un élément (album, concert…). Un même morceau existe souvent en plusieurs
// qualités : on prend la meilleure (VBR, sinon le premier MP3).
function tracksOf(meta, max = 15) {
  const id = meta.metadata?.identifier
  if (!id || meta.is_dark || meta.metadata?.['access-restricted-item'] === 'true') return []
  const files = (meta.files || []).filter((f) => /mp3/i.test(f.format || '') || /\.mp3$/i.test(f.name || ''))
  const vbr = files.filter((f) => f.format === 'VBR MP3')
  const pick = vbr.length ? vbr : files
  const m = meta.metadata
  const artist = first(m.creator) || first(m.artist) || ''
  return pick
    .sort((a, b) => (parseInt(a.track) || 0) - (parseInt(b.track) || 0) || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((f) => ({ f, ...cleanTitle(f.title || f.name.replace(/^.*\//, '').replace(/\.[^.]+$/, ''), f.creator || f.artist || artist, f.track) }))
    .map(({ f, title, artist: a }) => ({
      id: `ia:${id}/${f.name}`,
      src: 'archive',
      title,
      artist: a,
      album: first(m.title),
      artwork: `${API}/services/img/${id}`,
      duration: seconds(f.length),
      trackNo: parseInt(f.track) || undefined,
      year: String(first(m.year) || first(m.date) || '').slice(0, 4) || undefined,
      link: `${API}/details/${id}`
    }))
}

// Recherche : les éléments les plus téléchargés qui correspondent, puis leurs titres.
export async function search(q, items = 8) {
  const t = esc(q)
  if (!t) return []
  const r = await get('/advancedsearch.php', {
    q: `(title:(${t}) OR creator:(${t})) AND mediatype:audio AND ${LICENSED} AND format:MP3`,
    'fl[]': ['identifier'],
    'sort[]': 'downloads desc',
    rows: items,
    output: 'json'
  })
  const ids = (r.response?.docs || []).map((d) => d.identifier)
  const metas = await Promise.all(ids.map((id) => get('/metadata/' + id).catch(() => null)))
  return metas.filter(Boolean).flatMap((m) => tracksOf(m, 10))
}
