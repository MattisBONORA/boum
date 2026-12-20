import { useEffect, useMemo, useState } from 'preact/hooks'
import { createPortal } from 'preact/compat'
import { Icon, Artwork, PageTitle, Segmented, Empty, BackBar, Section, Btn, hoverProps } from '../components/ui.jsx'
import { plays, tracks, bt } from '../lib/store.js'
import { playNow } from '../lib/player.js'
import { route, href, go } from '../lib/router.js'
import { plural } from '../lib/util.js'
import { compute, yearRange, periodRange, MONTHS_S, DAYS_S, DAYS, MONTHS, momentOf } from './recap/compute.js'
import { makeSample } from './recap/sample.js'
import { useArtistPics } from './recap/hooks.js'
import { Story, Backdrop } from './recap/Story.jsx'
import '../styles/recap.css'

const MIN_PLAYS = 25

function defaultYear() {
  const now = new Date()
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()
}

const leave = () => (history.length > 1 ? history.back() : go(''))

// ---------- Récap (story plein écran) ----------
export function Recap() {
  const year = +route.value.query.year || defaultYear()
  const [sample, setSample] = useState(null)
  const [loading, setLoading] = useState(false)
  const real = useMemo(() => compute(plays.value, tracks.value, yearRange(year), bt.value.games || []), [plays.value, tracks.value, bt.value, year])
  const sampleData = useMemo(() => (sample ? compute(sample.plays, sample.tracks, yearRange(year), sample.games) : null), [sample])
  const enough = real.count >= MIN_PLAYS

  useEffect(() => {
    const prev = document.title
    document.title = `Récap ${year}`
    return () => { document.title = prev }
  }, [year])

  const openSample = async () => {
    setLoading(true)
    try { setSample(await makeSample(year)) } finally { setLoading(false) }
  }

  let body
  if (sampleData) body = <Story key="sample" d={sampleData} year={year} sample onClose={() => setSample(null)} />
  else if (enough) body = <Story key="real" d={real} year={year} onClose={leave} />
  else body = (
    <div class="rc-frame">
      <Backdrop pal={0} />
      <div class="rc-top"><div class="rc-brand">Boum <span>Récap {year}</span></div><button class="rc-iconbtn" onClick={leave} aria-label="Fermer"><Icon name="x-bold" size={16} /></button></div>
      <div class="rc-slide rc-center">
        <div class="rc-badge"><Icon name="confetti-fill" size={56} /></div>
        <h1 class="rc-title">Ton Récap {year} se remplit au fil de tes écoutes</h1>
        <p class="rc-sub">Il faut au moins {MIN_PLAYS} écoutes pour un Récap digne de ce nom. Tu en es à <b>{real.count}</b>. Chaque titre écouté plus de 30 secondes compte.</p>
        <div class="rc-meter"><i style={{ width: Math.min(100, (real.count / MIN_PLAYS) * 100) + '%' }} /></div>
        <div class="rc-actions">
          <button class="rc-btn" onClick={openSample} disabled={loading}><Icon name="eye" size={18} />{loading ? 'Préparation…' : 'Voir un aperçu'}</button>
          {real.count > 0 && <button class="rc-btn ghost" onClick={() => go('stats')}><Icon name="chart-bar" size={18} />Mes stats</button>}
        </div>
        <button class="rc-link" onClick={leave}>Fermer</button>
      </div>
    </div>
  )

  return (
    <>
      <div class="view" />
      {createPortal(<div class="rc-overlay">{body}</div>, document.body)}
    </>
  )
}

// ---------- Statistiques ----------
function Bars({ values, labels, peak, title, fmtTip }) {
  const max = Math.max(...values, 1)
  return (
    <div class="st-chart" role="img" aria-label={title}>
      {values.map((v, i) => (
        <div class={`st-col ${i === peak && v > 0 ? 'peak' : ''}`} title={fmtTip ? fmtTip(i, v) : ''}>
          <i style={{ height: Math.max(2, (v / max) * 100) + '%' }} />
          <small>{labels[i]}</small>
        </div>
      ))}
    </div>
  )
}

const minsOf = (ms) => Math.round(ms / 60000)
const fmtN = (n) => n.toLocaleString('fr-FR')

export function Stats() {
  const [period, setPeriod] = useState(route.value.query.p || 'year')
  const d = useMemo(() => compute(plays.value, tracks.value, periodRange(period), bt.value.games || []), [plays.value, tracks.value, period])
  const pic = useArtistPics(d.topArtists, 10)
  const year = defaultYear()
  const topA = d.topArtists.slice(0, 10)
  const topT = d.topTracks.slice(0, 10)
  const maxA = topA[0]?.ms || 1
  const hourLabels = Array.from({ length: 24 }, (_, h) => (h % 6 === 0 ? h + 'h' : ''))
  return (
    <div class="view st">
      <BackBar title="Statistiques" />
      <PageTitle>Statistiques</PageTitle>
      <Segmented value={period} onChange={setPeriod} options={[{ value: '7', label: '7 jours' }, { value: '30', label: '30 jours' }, { value: 'year', label: 'Cette année' }, { value: 'all', label: 'Tout' }]} />

      <a class="st-recap" href={href('recap')}>
        <div>
          <div class="st-recap-k">Ton année en musique</div>
          <div class="st-recap-t">Récap {year}</div>
        </div>
        <span class="st-recap-go"><Icon name="play-fill" size={18} /></span>
      </a>

      {!d.count ? (
        <Empty icon="chart-bar" title="Pas encore d’écoutes ici" text="Tes statistiques se remplissent toutes seules : chaque titre écouté plus de 30 secondes est compté.">
          <Btn icon="magnifying-glass" onClick={() => go('search')}>Trouver de la musique</Btn>
        </Empty>
      ) : (
        <>
          <div class="st-figs">
            <div class="st-fig"><b>{fmtN(d.minutes)}</b><span>minutes</span></div>
            <div class="st-fig"><b>{fmtN(d.count)}</b><span>écoutes</span></div>
            <div class="st-fig"><b>{fmtN(d.distinctArtists)}</b><span>artistes</span></div>
            <div class="st-fig"><b>{fmtN(d.distinctTracks)}</b><span>titres</span></div>
          </div>

          <div class="st-grid2">
            <Section title="Top artistes">
              <div class="st-list">
                {topA.map((a, i) => {
                  const link = a.artistId && !a.artistId.startsWith('lib:') ? href('artist/' + a.artistId) : href('artist/lib:' + a.name)
                  return (
                    <a class="st-artist" href={link}>
                      <span class="st-n">{i + 1}</span>
                      <Artwork src={pic(a)} round icon="user" size={48} />
                      <div class="st-main">
                        <div class="st-row-t ellipsis">{a.name}</div>
                        <div class="st-bar"><i style={{ width: (a.ms / maxA) * 100 + '%' }} /></div>
                      </div>
                      <span class="st-val">{fmtN(minsOf(a.ms))} min</span>
                    </a>
                  )
                })}
              </div>
            </Section>
            <Section title="Top titres">
              <div class="st-list">
                {topT.map((x, i) => (
                  <button class="st-track" {...hoverProps(x.track)} onClick={() => playNow(x.track)}>
                    <span class="st-n">{i + 1}</span>
                    <Artwork src={x.track.artwork} size={48} />
                    <div class="st-main"><div class="st-row-t ellipsis">{x.track.title}</div><div class="st-row-s ellipsis">{x.track.artist}</div></div>
                    <span class="st-val">{fmtN(x.n)}×</span>
                  </button>
                ))}
              </div>
            </Section>
          </div>

          {d.genres.length > 0 && (
            <Section title="Genres">
              <div class="st-genres">
                {d.genres.slice(0, 8).map((g) => (
                  <div class="st-genre">
                    <div class="st-genre-top"><span>{g.name}</span><b>{Math.round(g.share * 100)}%</b></div>
                    <div class="st-bar"><i style={{ width: (g.share / d.genres[0].share) * 100 + '%' }} /></div>
                  </div>
                ))}
              </div>
            </Section>
          )}

          <div class="st-grid2">
            <Section title="Par heure" sub={`Tu écoutes surtout ${momentOf(d.peakHour)}, vers ${d.peakHour} h`}>
              <Bars values={d.hours} labels={hourLabels} peak={d.peakHour} title="Écoute par heure" fmtTip={(h, v) => `${h} h : ${minsOf(v)} min`} />
            </Section>
            <Section title="Par jour" sub={`Ton jour préféré : le ${DAYS[d.peakDay].toLowerCase()}`}>
              <Bars values={d.week} labels={DAYS_S} peak={d.peakDay} title="Écoute par jour de la semaine" fmtTip={(i, v) => `${DAYS[i]} : ${minsOf(v)} min`} />
            </Section>
          </div>

          {(period === 'year' || period === 'all') && (
            <Section title="Par mois" sub={`Mois le plus intense : ${MONTHS[d.peakMonth].toLowerCase()}`}>
              <Bars values={d.months} labels={MONTHS_S} peak={d.peakMonth} title="Écoute par mois" fmtTip={(m, v) => `${MONTHS[m]} : ${minsOf(v)} min`} />
            </Section>
          )}

          <Section title="Régularité">
            <div class="st-figs three">
              <div class="st-fig"><b>{d.longest}</b><span>{d.longest > 1 ? 'jours d’affilée (record)' : 'jour (record)'}</span></div>
              <div class="st-fig"><b>{d.current}</b><span>{d.current > 1 ? 'jours de série en cours' : 'jour de série en cours'}</span></div>
              <div class="st-fig"><b>{d.activeDays}</b><span>{plural(d.activeDays, 'jour', 'jours').replace(/^\S+ /, '')} d’écoute</span></div>
            </div>
          </Section>

          <Section title="Ta personnalité musicale">
            <div class="st-persona">
              <div class="st-persona-ic"><Icon name={d.personality.icon} size={34} /></div>
              <div><div class="st-persona-t">{d.personality.name}</div><p class="dim">{d.personality.text}</p></div>
            </div>
          </Section>
        </>
      )}
    </div>
  )
}
