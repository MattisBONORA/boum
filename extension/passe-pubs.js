// Boum · passe-pubs 1.1
// Tourne uniquement dans le lecteur YouTube intégré à Boum (sur tout autre site, ne fait rien).
// Pendant une pub : clique sur « Ignorer » dès qu'il apparaît ; sinon avance la pub, mais seulement
// jusqu'où YouTube l'a déjà chargée. (Sauter d'un coup à la toute fin laissait parfois le lecteur
// figé jusqu'à 15 s : il attendait des morceaux de pub qu'il n'avait pas encore.)
// Prévient Boum de ce qu'elle fait. Boum peut aussi lui demander un journal détaillé, ajuster
// sa façon de faire (pour les tests) ou la recharger quand ses fichiers ont été mis à jour.
;(() => {
  if (window.top === window) return
  const VER = '1.1'
  const BOUM = ['https://mattisbonora.github.io', 'http://localhost:5173']
  const parent = (location.ancestorOrigins && location.ancestorOrigins[0]) || document.referrer || ''
  const boum = BOUM.find((o) => parent.startsWith(o))
  if (!boum) return

  const say = (type, extra) => {
    try { window.parent.postMessage({ source: 'boum-pubs', v: 2, type, ...extra }, boum) } catch {}
  }

  // Réglages. Boum peut les changer pendant les tests (message « cfg »).
  // margin : on s'arrête un peu avant la fin de la partie chargée (secondes).
  // rate : vitesse pendant la pub (0 = on n'y touche pas). diag : journal détaillé.
  const cfg = { margin: 0.25, rate: 0, diag: false }

  addEventListener('message', (e) => {
    const d = e.data
    if (e.origin !== boum || e.source !== window.parent || !d || typeof d !== 'object' || d.source !== 'boum') return
    if (d.type === 'cfg' && d.cfg && typeof d.cfg === 'object') {
      for (const k of Object.keys(cfg)) if (k in d.cfg) cfg[k] = d.cfg[k]
      say('cfg', { cfg: { ...cfg } })
    } else if (d.type === 'reload-ext') {
      // Les fichiers de l'extension ont changé : on la recharge (Boum recharge ensuite la page).
      try { chrome.runtime.sendMessage('reload') } catch {}
    }
  })

  const SKIP = [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-slot button',
    'button[id^="skip-button"]'
  ].join(',')

  const shown = (el) => {
    if (!el || el.offsetParent === null) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0
  }

  const playerEl = () => document.querySelector('.html5-video-player')
  const inAdNow = (p) => !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'))

  // Jusqu'où la vidéo est chargée sans trou, à partir de la position actuelle.
  function loadedEnd(v) {
    const t = v.currentTime
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= t + 0.3 && v.buffered.end(i) >= t) return v.buffered.end(i)
    }
    return t
  }

  let inAd = false
  let adStart = 0
  let jumps = 0
  let lastJump = 0
  let sped = false
  let watched = null

  const normalSpeed = (v) => { if (v && sped) { v.playbackRate = 1; sped = false } }

  function watch(v) {
    if (watched === v) return
    watched = v
    for (const n of ['waiting', 'stalled', 'ended', 'seeking', 'seeked', 'emptied', 'loadedmetadata', 'playing', 'pause']) {
      v.addEventListener(n, () => {
        // Nouvelle source sans pub = le morceau : vitesse normale tout de suite.
        if (!inAdNow(playerEl())) normalSpeed(v)
        if (cfg.diag) say('ev', { n, t: +v.currentTime.toFixed(2), d: +(v.duration || 0).toFixed(2), rs: v.readyState })
      })
    }
  }

  function tick() {
    const p = playerEl()
    if (!p) return
    const v = p.querySelector('video')
    if (v) watch(v)
    const now = Date.now()
    if (!inAdNow(p)) {
      if (inAd) {
        inAd = false
        normalSpeed(v)
        say('end', { ms: now - adStart, jumps })
      }
      return
    }
    if (!inAd) { inAd = true; adStart = now; jumps = 0; say('start') }

    // 1) Bouton « Ignorer » affiché : on clique dessus.
    const btn = [...document.querySelectorAll(SKIP)].find(shown)
    if (btn) { btn.click(); say('skip'); return }
    if (!v || !isFinite(v.duration) || v.duration <= 0) return

    // 2) Sinon on avance la pub jusqu'à la fin de ce qui est chargé. YouTube charge la suite
    //    aussitôt (il voit qu'il n'a plus rien d'avance) ; on recommence jusqu'à la fin.
    if (cfg.rate && v.playbackRate !== cfg.rate) { v.playbackRate = cfg.rate; sped = true }
    const end = Math.min(v.duration, loadedEnd(v))
    const target = end - cfg.margin
    if (target > v.currentTime + 0.5 && now - lastJump > 200) {
      lastJump = now
      jumps++
      v.currentTime = target
      say('jump', { d: Math.round(v.duration), to: +target.toFixed(1) })
    }
    if (cfg.diag) {
      say('diag', {
        t: +v.currentTime.toFixed(2), d: +v.duration.toFixed(2), be: +end.toFixed(2), rs: v.readyState, ns: v.networkState,
        p: v.paused, e: v.ended, r: v.playbackRate, cls: [...p.classList].filter((c) => /mode|^ad-/.test(c)).join(' ')
      })
    }
  }

  const start = () => {
    say('hello', { ver: VER })
    setInterval(tick, 200)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
