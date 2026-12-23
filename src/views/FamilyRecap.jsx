import { PageTitle, BackBar, Artwork, Icon, Section, useAsync, Loading, ErrorBox, Empty, hoverProps } from '../components/ui.jsx'
import { familyStats, myUid } from '../lib/sync.js'
import { playNow } from '../lib/player.js'
import { plural } from '../lib/util.js'

/*
  Récap de la famille (30 derniers jours) : chacun partage ses chiffres (minutes, titres et
  artistes préférés), mis à jour toutes les heures. Les écoutes détaillées restent privées.
*/
export function FamilyRecap() {
  const { data, error, loading, reload } = useAsync(() => familyStats(), [])
  if (error) return <div class="view"><BackBar /><ErrorBox error={error} retry={reload} /></div>
  if (loading || !data) return <div class="view"><BackBar /><Loading /></div>
  const people = data.filter((p) => (p.min || 0) > 0).sort((a, b) => (b.min || 0) - (a.min || 0))
  if (!people.length) return <div class="view"><BackBar /><PageTitle>Récap de la famille</PageTitle><Empty icon="users" title="Pas encore assez d’écoutes" text="Le Récap de la famille se remplit au fil des écoutes de chacun (mis à jour toutes les heures)." /></div>
  const total = people.reduce((s, p) => s + (p.min || 0), 0)
  // Titres et artistes de toute la famille
  const tr = {}, ar = {}
  for (const p of people) {
    for (const t of p.topT || []) { const k = t.id; tr[k] = tr[k] || { t, n: 0, who: new Set() }; tr[k].n += t.n || 1; tr[k].who.add(p.name) }
    for (const a of p.topA || []) { ar[a.name] = ar[a.name] || { name: a.name, min: 0, who: new Set() }; ar[a.name].min += a.min || 0; ar[a.name].who.add(p.name) }
  }
  const topT = Object.values(tr).sort((a, b) => b.n - a.n).slice(0, 10)
  const topA = Object.values(ar).sort((a, b) => b.min - a.min).slice(0, 8)
  const together = Object.values(tr).filter((x) => x.who.size > 1).sort((a, b) => b.who.size - a.who.size || b.n - a.n).slice(0, 6)
  return (
    <div class="view fam-recap">
      <BackBar />
      <PageTitle>Récap de la famille</PageTitle>
      <p class="dim">Les 30 derniers jours · {plural(people.length, 'personne', 'personnes')} · {total.toLocaleString('fr-FR')} minutes écoutées ensemble</p>

      <Section title="Qui écoute le plus">
        <div class="fr-podium">
          {people.map((p, i) => (
            <div class={`fr-person ${p.uid === myUid() ? 'me' : ''}`}>
              <span class="fr-rank">{i + 1}</span>
              <span class="prof-av">{(p.name || '?').slice(0, 1).toUpperCase()}</span>
              <span class="fr-name"><b>{p.name || 'Sans prénom'}</b><span class="dim small">{p.topA?.[0] ? 'Fan de ' + p.topA[0].name : ''}</span></span>
              <span class="fr-min">{(p.min || 0).toLocaleString('fr-FR')} min</span>
              <i class="fr-bar" style={{ width: Math.max(6, ((p.min || 0) / (people[0].min || 1)) * 100) + '%' }} />
            </div>
          ))}
        </div>
      </Section>

      {together.length > 0 && (
        <Section title="Vos titres en commun">
          <div class="add-list">{together.map(({ t, who }) => <FamRow t={t} sub={[...who].join(', ')} />)}</div>
        </Section>
      )}

      <Section title="Le top de la famille">
        <div class="add-list">{topT.map(({ t, n }, i) => <FamRow t={t} rank={i + 1} sub={`${t.artist} · ${plural(n, 'écoute', 'écoutes')}`} />)}</div>
      </Section>

      <Section title="Les artistes de la famille">
        <div class="fr-artists">
          {topA.map((a) => <div class="fr-artist"><b>{a.name}</b><span class="dim small">{a.min} min · {[...a.who].join(', ')}</span></div>)}
        </div>
      </Section>

      <Section title="Le titre préféré de chacun">
        <div class="add-list">{people.filter((p) => p.topT?.[0]).map((p) => <FamRow t={p.topT[0]} sub={`${p.name} · ${plural(p.topT[0].n, 'écoute', 'écoutes')}`} />)}</div>
      </Section>
    </div>
  )
}

function FamRow({ t, sub, rank }) {
  return (
    <div class="add-row" role="button" {...hoverProps(t)} onClick={() => playNow(t)}>
      <div class="add-main">
        {rank && <span class="fr-n">{rank}</span>}
        <Artwork src={t.artwork} size={44} />
        <div class="trow-main"><div class="ellipsis">{t.title}</div><div class="ellipsis dim small">{sub}</div></div>
      </div>
      <Icon name="play-fill" size={18} class="dim2" />
    </div>
  )
}
