import { useEffect, useRef, useState } from 'preact/hooks'
import { version as scriptVersion } from '../../extension/manifest.json'
import { Icon, Artwork } from './ui.jsx'
import { bands, profiles, profile, boost, boostDb, chooseMix as setMix, mixActive, tuneMix as setTune, readLevels, MAX_DB, BOOSTS } from '../lib/equalizer.js'
import { curvePath, xOf } from '../lib/eq-curve.js'
import { backgroundAudio, mode, playing, displayedTrack, toggle } from '../lib/player.js'
import { energySaver, ytExtVer, ytGain, ytEq, ytMix, setYtMix, followMix, strongScript } from '../lib/youtube.js'
import { isHandheld } from '../lib/util.js'

// Un geste ici s'applique aussi aux vidéos YouTube du téléphone (followMix).
const chooseMix = (...a) => { followMix(); setMix(...a) }
const tuneMix = (change) => { followMix(); setTune(change) }

// Mixage audio : le même bloc dans les Réglages et dans les réglages du morceau.
export function Switch({ checked, onChange, label }) {
  return <label class="switch"><input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} /><span /></label>
}
const Line = ({ title, hint, children }) => <div class="set-row no-ic"><div class="set-title">{title}</div>{children}{hint && <div class="hint">{hint}</div>}</div>

// Couleur de chaque mix : le pad, la courbe et la lumière de la console.
const COLORS = {
  original: '#c9ccd6', balanced: '#ff8a3d', techno: '#9b5cff', vocal: '#ff4f93',
  rap: '#ffc02e', bass: '#ff4136', night: '#4c7dff', custom: '#2edbb4'
}
const NAMES = ['Basses', 'Corps', 'Voix', 'Aigus']
const VIEW = MAX_DB + 1.6 // dB en haut et en bas de la courbe, avec une marge
const signed = (db) => (db > 0 ? '+' : db < 0 ? '−' : '') + String(Math.abs(db)).replace('.', ',')
const half = (x) => Math.max(-MAX_DB, Math.min(MAX_DB, Math.round(x * 2) / 2))

// La platine : la pochette du titre tourne quand la musique joue. La toucher met en pause.
function Platter() {
  const t = displayedTrack.value
  const on = playing.value
  return <button class={'dj-platter' + (on ? ' on' : '')} disabled={!t} onClick={toggle} aria-label={on ? 'Arrêter la platine' : 'Lancer la platine'}>
    <span class="dj-disc"><Artwork src={t?.artwork} size={62} round icon="vinyl-record" /></span>
    <span class="dj-shine" />
    <svg class="dj-arm" viewBox="0 0 40 100" aria-hidden="true"><circle cx="29" cy="12" r="9" /><path d="M29 12 L27 62 L14 84" /><rect x="7" y="80" width="11" height="17" rx="3" transform="rotate(28 12 88)" /></svg>
  </button>
}

// Un curseur posé sur la courbe. Seul le bouton se prend : le reste laisse défiler la page.
function Fader({ i, db, onGrab }) {
  const from = useRef(null)
  const put = (v) => { const next = half(v); if (next !== db) tuneMix((all) => { all[i] = next; return { db: all } }) }
  const end = () => { if (from.current) { from.current = null; onGrab(false) } }
  const stop = (e) => e.stopPropagation()
  return <div class="dj-fader" style={{ left: xOf(bands[i][1], 100) + '%' }}>
    <button class="dj-cap" role="slider" aria-orientation="vertical" aria-label={NAMES[i]}
      aria-valuemin={-MAX_DB} aria-valuemax={MAX_DB} aria-valuenow={db} aria-valuetext={signed(db) + ' dB'}
      style={{ top: 50 - db / VIEW * 50 + '%' }}
      onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop}
      onPointerDown={(e) => { stop(e); if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); from.current = { y: e.clientY, db, h: e.currentTarget.parentNode.clientHeight }; onGrab(true) }}
      onPointerMove={(e) => { const f = from.current; if (f) put(f.db - (e.clientY - f.y) / f.h * 2 * VIEW) }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDblClick={() => put(0)}
      onKeyDown={(e) => {
        const v = { ArrowUp: db + 0.5, ArrowRight: db + 0.5, ArrowDown: db - 0.5, ArrowLeft: db - 0.5, Home: -MAX_DB, End: MAX_DB }[e.key]
        if (v != null) { e.preventDefault(); stop(e); put(v) }
      }} />
  </div>
}

// Le son en direct derrière la courbe, quand Boum y a accès (fichiers, Audius, extraits).
function Levels() {
  const ref = useRef()
  const live = mixActive.value && playing.value && !energySaver.value
  useEffect(() => {
    const cv = ref.current
    if (!live || !cv) return
    const g = cv.getContext('2d'), bins = new Uint8Array(1024), N = 40
    const edge = Array.from({ length: N + 1 }, (_, k) => Math.max(1, Math.round(30 * (16000 / 30) ** (k / N) / 23.4)))
    const color = getComputedStyle(cv).getPropertyValue('--mix').trim() || '#fff'
    let id, top = 60
    const draw = () => {
      id = requestAnimationFrame(draw)
      const w = cv.clientWidth, h = cv.clientHeight
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
      g.clearRect(0, 0, w, h)
      if (!readLevels(bins)) return
      g.fillStyle = color
      let max = 0
      for (let k = 0; k < N; k++) {
        let v = 0
        for (let b = edge[k]; b <= Math.max(edge[k], edge[k + 1] - 1); b++) v = Math.max(v, bins[b])
        max = Math.max(max, v)
        const tall = Math.min(1, v / top) ** 1.6 * h * 0.92
        g.fillRect(k * w / N + 1, h - tall, w / N - 2, tall)
      }
      top = Math.max(40, max, top * 0.995)
    }
    draw()
    return () => cancelAnimationFrame(id)
  }, [live, profile.value])
  return <canvas ref={ref} class="dj-levels" aria-hidden="true" />
}

export function MixSettings({ compact }) {
  const [grab, setGrab] = useState(false)
  const key = profile.value
  const active = mixActive.value && key !== 'original'
  const extra = key !== 'original' && boost.value
  const onYt = mode.value === 'yt' && (ytEq.value || ytGain.value > 0)
  const oldScript = !!ytExtVer.value && ytExtVer.value.localeCompare(scriptVersion, 'en', { numeric: true }) < 0
  const phone = isHandheld()
  const state = active ? 'Mix actif' : onYt ? 'YouTube · ' + [ytEq.value && 'mix actif', ytGain.value && `+${ytGain.value} dB` + (ytEq.value ? '' : ' actif')].filter(Boolean).join(' · ') : backgroundAudio.value ? 'Son d’origine · priorité à l’arrière-plan' : energySaver.value ? 'Son d’origine en mode éco' :
    mode.value === 'soundcloud' ? 'Son d’origine · SoundCloud ne permet pas le mixage' :
    mode.value === 'native' ? 'Son d’origine · piste audio du téléphone' :
    mode.value === 'yt' ? 'Lecteur YouTube intégré · son d’origine' :
    mode.value && key !== 'original' ? 'Son d’origine · prochain titre compatible' : 'Sur cet appareil'
  const W = 320, H = 168
  const live = active || onYt
  const line = curvePath(key, W, H, VIEW)
  const mix = profiles[key]
  const room = mix.room || 0
  // Avant la 1.16, le passe-pubs joue Night sans sa résonance.
  const dryScript = room > 0 && onYt && !!ytExtVer.value && ytExtVer.value.localeCompare('1.16', 'en', { numeric: true }) < 0
  // Avant la 1.17, il s'arrête à +5 dB, et à 6 dB par réglage.
  const softScript = onYt && !!ytExtVer.value && !strongScript(ytExtVer.value) && ((extra && boostDb.value > 5) || mix.db.some((x) => Math.abs(x) > 6))
  // Téléphone, passe-pubs présent mais interrupteur coupé : dire que ce mix ne s'entend pas, et proposer de l'activer.
  const muted = phone && mode.value === 'yt' && key !== 'original' && !onYt && !ytMix.value && !!ytExtVer.value && !oldScript && !backgroundAudio.value && !energySaver.value
  const install = import.meta.env.BASE_URL + (phone ? 'boum-' + scriptVersion + '.user.js' : 'boum-extension.zip')
  return <div class="set-group mix">
    {!compact && <h3>Mixage audio</h3>}
    <div class={'dj' + (key === 'original' ? ' flat' : '') + (key === 'night' ? ' dusk' : '') + (playing.value ? ' live' : '')} style={{ '--mix': COLORS[key] }}>
      <div class="dj-head">
        <Platter />
        <div class="dj-info">
          <div class="dj-name">{mix.name}{extra && <span class="mix-gain">+{boostDb.value} dB</span>}</div>
          <p>{mix.hint}</p>
          <div class={'mix-state' + (live ? ' on' : '')}><i /><span role="status">{state}</span></div>
        </div>
      </div>
      <div class={'dj-eq' + (grab ? ' grab' : '')}>
        <Levels />
        <svg class="mix-curve" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="mix-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--mix)" stop-opacity=".5" /><stop offset="1" stop-color="var(--mix)" stop-opacity="0" /></linearGradient></defs>
          <line class="mix-grid zero" x1="0" x2={W} y1={H / 2} y2={H / 2} />
          <path class="mix-area" d={line + `L${W} ${H}L0 ${H}Z`} />
          <path class="mix-line" d={line} />
        </svg>
        {bands.map((b, i) => <Fader key={i} i={i} db={mix.db[i]} onGrab={setGrab} />)}
      </div>
      <div class="dj-labels" aria-hidden="true">{bands.map((b, i) =>
        <span key={i} style={{ left: xOf(b[1], 100) + '%' }}><b>{signed(mix.db[i])}</b>{NAMES[i]}</span>)}</div>
      <label class="dj-room"><Icon name="waveform" size={18} /><span>Résonance</span>
        <input type="range" min="0" max="60" step="2" value={Math.round(room * 100)} style={{ '--v': room / 0.6 * 100 + '%' }}
          aria-label="Résonance" onInput={(e) => { const v = e.target.value / 100; tuneMix(() => ({ room: v })) }} />
      </label>
      <div class="dj-pads" role="group" aria-label="Profil sonore">
        {Object.entries(profiles).map(([id, p]) =>
          <button key={id} class="dj-pad" style={{ '--pad': COLORS[id] }} aria-label={p.name} aria-pressed={key === id} onClick={() => chooseMix(id)}>
            <svg viewBox="0 0 44 22" aria-hidden="true"><path d={curvePath(id, 44, 22, MAX_DB, 24)} /></svg>
            <b>{p.name}</b>
          </button>)}
      </div>
    </div>
    {muted && <div class="mix-need">
      <p>Ce mix ne s’applique pas encore aux vidéos YouTube. Une fois activé, le son peut se couper plus facilement quand l’écran s’éteint.</p>
      <button class="btn btn-tinted btn-sm" onClick={() => setYtMix(true)}>Activer sur les vidéos</button>
    </div>}
    {(dryScript || softScript) && <div class="mix-need">
      <p>{dryScript ? `La résonance sur YouTube demande la version ${scriptVersion} du passe-pubs. Avec la ${ytExtVer.value}, tu entends déjà les basses et les aigus du mix.`
        : `Sur YouTube, ce mix joue moins fort que prévu avec la version ${ytExtVer.value} du passe-pubs. Installe la ${scriptVersion} pour l’avoir en entier.`}</p>
      <a class="btn btn-tinted btn-sm" href={install}>Installer la version {scriptVersion}</a>
    </div>}
    {key !== 'original' && <div class="set-card mix-boost">
      <Line title="Gain supplémentaire"
        hint="Pour les morceaux faibles. Un limiteur réduit les crêtes. Commence à faible volume.">
        <Switch checked={boost.value} onChange={on => chooseMix(key, on)} label="Gain supplémentaire" />
      </Line>
      {extra && <div class="mix-level"><div class="segmented" role="group" aria-label="Niveau du gain">
        {BOOSTS.map(db => <button key={db} class={boostDb.value === db ? 'on' : ''} aria-pressed={boostDb.value === db} onClick={() => chooseMix(key, true, db)}>+{db} dB</button>)}
      </div></div>}
    </div>}
    {phone && key !== 'original' && <div class="set-card mix-boost">
      <Line title="Mixage des vidéos YouTube"
        hint="Coupé, le son d’origine résiste mieux à l’écran verrouillé. Activé, le mixage suit aussi les vidéos si le navigateur le permet.">
        <Switch checked={ytMix.value} onChange={setYtMix} label="Mixage des vidéos YouTube" />
      </Line>
    </div>}
    {key !== 'original' && mode.value === 'yt' && !live && (!ytExtVer.value || oldScript) &&
      <div class="mix-need">
        <p>{oldScript ? `La version ${ytExtVer.value} du passe-pubs ne sait pas mixer les vidéos.` : 'Sur YouTube, le mixage passe par ' + (phone ? 'le script' : 'l’extension') + ' passe-pubs. ' + (phone ? 'Il n’est pas détecté : si tu viens de l’installer, recharge Boum.' : 'Elle n’est pas détectée : si tu viens de l’installer, recharge Boum.')}</p>
        {!oldScript && !phone && <button class="btn btn-tinted btn-sm" onClick={() => location.reload()}>Recharger Boum</button>}
        <a class="btn btn-tinted btn-sm" href={install}>Installer la version {scriptVersion}</a>
      </div>}
    {!compact && <p class="dim small" style={{margin: '8px 4px'}}>Le mixage s’applique à tes fichiers, à Audius, Jamendo, Internet Archive et aux extraits. Pour les vidéos YouTube, il faut l’extension ou le script {scriptVersion}. SoundCloud garde son son d’origine, car son lecteur est fermé. Le mode éco et la priorité à l’arrière-plan privilégient aussi le son d’origine.</p>}
  </div>
}
