// Boum · passe-pubs 1.17
// Tourne uniquement dans le lecteur YouTube intégré à Boum (sur tout autre site, ne fait rien).
// Pendant une pub, elle l'avance jusqu'au bout :
// - par petits sauts, jusqu'où YouTube l'a déjà chargée (sauter d'un coup à la toute fin laissait
//   parfois le lecteur figé jusqu'à 15 s) ;
// - pour une pub très longue (certaines durent 20 min), d'abord un grand saut à 20 s de la fin.
// Sur mobile on accélère aussi la partie que le lecteur ne permet pas de sauter.
// Elle ne clique pas sur « Ignorer » : YouTube ne tient compte que des vrais clics de souris
// (essayé : le bouton cliqué par l'extension ne fait rien).
// Prévient Boum de ce qu'elle fait. Boum peut aussi lui demander un journal détaillé, ajuster
// sa façon de faire (pour les tests) ou la recharger quand ses fichiers ont été mis à jour.
;(() => {
  if (window.top === window) return
  const VER = '1.17'
  const BOUM = ['https://mattisbonora.github.io', 'http://localhost:5173']
  const parent = (location.ancestorOrigins && location.ancestorOrigins[0]) || document.referrer || ''
  let boum
  try { boum = new URL(parent).origin } catch { return }
  if (!BOUM.includes(boum)) return
  // Évite deux installations simultanées (extension et script utilisateur).
  if (document.documentElement?.hasAttribute('data-boum-pubs')) return
  document.documentElement?.setAttribute('data-boum-pubs', VER)

  function requestPlayback() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'
    } catch {}
  }
  requestPlayback()
  document.addEventListener('playing', requestPlayback, true)
  window.addEventListener('pageshow', requestPlayback)

  const say = (type, extra) => {
    try { window.parent.postMessage({ source: 'boum-pubs', v: 2, type, ...extra }, boum) } catch {}
  }

  // Le système peut donner les commandes multimédias à l'iframe qui émet le son.
  // Seul le lecteur actif les renvoie à Boum.
  const mobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  let active = false
  let unlock = false
  let demandSound = false
  let soundButton
  // Safari peut exiger un geste DANS l'iframe d'origine de la vidéo.
  function updateSoundButton() {
    if (!active || !unlock || inAd || !watched || !document.body) { soundButton?.remove(); return }
    if (!soundButton) {
      soundButton = document.createElement('button')
      soundButton.textContent = 'Activer le son'
      soundButton.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483647;padding:0;border:0;background:#ff5c39;color:white;font:600 15px system-ui;white-space:nowrap'
      soundButton.onclick = async () => {
        if (!active || !unlock || inAd || inAdNow(playerEl()) || !watched) return
        const video = watched
        try {
          if (!demandSound) { await video.play(); if (active && watched === video && !inAd) say('sound-on'); return }
          video.muted = false
          if (!video.volume) video.volume = 1
          await video.play()
          if (watched === video && !video.muted && active && !inAd) say('sound-on')
        } catch { soundButton.textContent = 'Réessayer le son' }
      }
    }
    if (!soundButton.isConnected) document.body.append(soundButton)
    say('unlock-ready')
  }
  // Le geste doit avoir lieu dans la fenêtre qui possède la vidéo.
  let miniButton, miniTimer
  function reportMini(error = false) {
    if (!active || !mobile) return
    const v = watched
    let available = false
    try {
      available = !!v && !v.disablePictureInPicture && !!(
        (document.pictureInPictureEnabled && v.requestPictureInPicture) ||
        (v.webkitSetPresentationMode && v.webkitSupportsPresentationMode?.('picture-in-picture')))
    } catch {}
    const open = !!v && (document.pictureInPictureElement === v || v.webkitPresentationMode === 'picture-in-picture')
    say('pip-state', { available, open, prompt: !!miniButton?.isConnected, error })
  }
  function hideMini() {
    clearTimeout(miniTimer)
    miniButton?.remove()
  }
  function showMini() {
    if (!active || !demandSound || !watched || unlock || inAd || !document.body) return
    hideMini()
    const v = watched
    miniButton = document.createElement('button')
    miniButton.textContent = 'Mini-fenêtre'
    miniButton.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483647;border:0;background:#ff5c39;color:white;font:600 16px system-ui'
    miniButton.onclick = async () => {
      if (!active || watched !== v || inAd || inAdNow(playerEl())) return
      hideMini()
      try {
        if (document.pictureInPictureEnabled && v.requestPictureInPicture) await v.requestPictureInPicture()
        else v.webkitSetPresentationMode('picture-in-picture')
        reportMini()
      } catch { reportMini(true) }
    }
    document.body.append(miniButton)
    reportMini()
    miniTimer = setTimeout(() => { hideMini(); reportMini() }, 14000)
  }
  function mediaSession(d) {
    active = !!d.active
    unlock = active && !!d.unlock
    demandSound = !!d.confirmed
    if (!active || unlock || !demandSound) hideMini()
    updateSoundButton()
    reportMini()
    if (active) requestPlayback()
    const session = navigator.mediaSession
    if (!session) return
    try {
      session.metadata = active ? new MediaMetadata({ title: d.title, artist: d.artist }) : null
    } catch {}
    for (const action of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto']) {
      try {
        session.setActionHandler(action, active ? (e) => {
          if (!active) return
          // Le système réveille parfois cette fenêtre avant la page Boum.
          // Profiter de la vraie commande Lecture sur le média en pause.
          if (action === 'play' && demandSound && watched?.paused && !watched.ended &&
              !inAd && !inAdNow(playerEl()) && playerEl()?.contains(watched)) {
            requestPlayback()
            try { watched.play().catch(() => {}) } catch {}
          }
          say('media', { action, time: e?.seekTime })
        } : null)
      } catch {}
    }
  }

  // Le lecteur peut proposer une piste audio publique à côté de la vidéo.
  // Pas de déchiffrement, de clé ni de requête à un service intermédiaire.
  let combined = false
  let wanted = ''
  let offered = ''
  let nextOffer = 0
  function offerAudio() {
    if (!mobile || !wanted || wanted === offered) return
    try {
      let response
      try {
        const raw = playerEl()?.getPlayerResponse?.()
        response = typeof raw === 'string' ? JSON.parse(raw) : raw
      } catch {}
      if (response?.videoDetails?.videoId !== wanted || !response.streamingData) response = window.ytInitialPlayerResponse
      const info = response?.videoDetails
      if (info?.videoId !== wanted || info.isPrivate || info.isLive || response.playabilityStatus?.status !== 'OK') return
      const audio = document.createElement('audio')
      const playable = f => f.url && !f.signatureCipher && !f.cipher && !f.drmFamilies?.length &&
        !f.licenseInfos?.length && (!f.audioTrack || f.audioTrack.audioIsDefault) && audio.canPlayType(f.mimeType)
      const available = (response.streamingData?.adaptiveFormats || []).filter(f =>
        f.mimeType?.startsWith('audio/') && playable(f))
      let track = available.find(f => f.mimeType.startsWith('audio/mp4')) || available[0]
      // En dernier recours, le lecteur audio du téléphone sait parfois lire
      // le son du petit MP4 public fourni tel quel avec le morceau.
      if (!track && combined && !navigator.connection?.saveData) {
        track = (response.streamingData?.formats || []).filter(f =>
          f.height > 0 && f.height <= 360 && /^video\/mp4;.*\bmp4a\.40\./i.test(f.mimeType) && playable(f))
          .sort((a,b) => a.bitrate - b.bitrate)[0]
      }
      if (!track) return
      const url = new URL(track.url)
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.googlevideo.com') || url.pathname !== '/videoplayback') return
      offered = wanted
      say('audio', { id: wanted, url: track.url, mime: track.mimeType })
    } catch {}
  }

  // Réglages. Boum peut les changer pendant les tests (message « cfg »).
  // margin : on s'arrête un peu avant la fin de la partie chargée (secondes).
  // far : pub très longue → on saute d'un coup jusqu'à « far » secondes de la fin (0 = jamais).
  // rate : vitesse pendant la pub (0 = on n'y touche pas). jump : avancer la pub.
  // skip : cliquer « Ignorer » (sans effet aujourd'hui, gardé pour les tests). diag : journal détaillé.
  const cfg = { margin: 0.15, far: 20, rate: mobile ? 16 : 4, jump: true, skip: false, diag: false }

  // Le lecteur intégré limite son volume à 100 %. Travailler dans son
  // document, uniquement sur une source de même origine déjà en lecture.
  // Une source distante sans CORS deviendrait muette une fois connectée.
  // Mixage demandé par Boum : gain (8 dB au plus) et profil (quatre corrections, 10 dB au plus chacune).
  // Mêmes filtres que src/lib/equalizer.js, pour un son identique dans tous les lecteurs.
  let context, curve, gainRequest, mix = null
  const graphs = new WeakMap()
  const BANDS = [['lowshelf', 96], ['peaking', 290, 0.85], ['peaking', 2350, 0.8], ['highshelf', 7800]]
  const HEAD = 4 // réserve avant la courbe finale, qui n'accepte que des valeurs de -1 à 1
  function gainCurve() {
    if (curve) return curve
    curve = new Float32Array(16385)
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 8192 - 1) * HEAD
      // Zone fidèle, puis transition douce vers un plafond de -1 dBFS.
      const level = Math.abs(x)
      curve[i] = level <= 0.8 ? x : Math.sign(x) * (0.8 + 0.09 * Math.tanh((level - 0.8) / 0.09))
    }
    return curve
  }
  function readMix(d) {
    const clamp = (x, a, b) => Math.max(a, Math.min(b, Number.isFinite(x) ? x : 0))
    const db = clamp(d.db, 0, 8)
    const eq = Array.isArray(d.eq) && d.eq.length === BANDS.length ? d.eq.map((x) => clamp(x, -10, 10)) : null
    return db || eq ? { db, eq, trim: eq ? clamp(d.trim, -6, 0) : 0, room: eq ? clamp(d.room, 0, 0.6) : 0 } : null
  }
  // Résonance (mix Night) : une pièce fabriquée par calcul, qui s'assombrit en s'éteignant.
  // Les graves n'y entrent pas : ils restent nets et l'écho ne brouille pas la basse.
  function makeRoom(ctx, from, to) {
    const rate = ctx.sampleRate, n = Math.round(rate * 2.4), wait = Math.round(rate * 0.024)
    const echo = ctx.createBuffer(2, n, rate)
    for (let c = 0; c < 2; c++) {
      const out = echo.getChannelData(c)
      let seed = 7919 + c * 104729, low = 0
      for (let i = wait; i < n; i++) {
        seed = (seed * 16807) % 2147483647
        const t = (i - wait) / rate
        low += ((seed / 1073741824 - 1) - low) * (0.10 + 0.42 * Math.exp(-t * 2.6))
        out[i] = low * Math.exp(-t * 2.9) * Math.min(1, t / 0.012) * Math.min(1, (n - i) / (rate * 0.1))
      }
    }
    const send = ctx.createGain(), cut = ctx.createBiquadFilter(), hall = ctx.createConvolver()
    send.gain.value = 0
    cut.type = 'highpass'
    cut.frequency.value = 210
    hall.buffer = echo
    from.connect(send).connect(cut).connect(hall).connect(to)
    return send
  }
  function buildGraph(video) {
    const dry = context.createGain()
    const wet = context.createGain()
    wet.gain.value = 0
    const filters = BANDS.map(([type, hz, q]) => {
      const f = context.createBiquadFilter()
      f.type = type
      f.frequency.value = Math.min(hz, context.sampleRate * 0.45)
      if (q) f.Q.value = q
      f.gain.value = 0
      return f
    })
    const level = context.createGain()
    // Le compresseur retient les crêtes ; il ajoute lui-même du volume, qu'on retire juste après.
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -4
    limiter.knee.value = 3
    limiter.ratio.value = 14
    limiter.attack.value = 0.002
    limiter.release.value = 0.12
    const undo = context.createGain()
    undo.gain.value = MAKEUP / HEAD
    const shape = context.createWaveShaper()
    shape.curve = gainCurve()
    dry.connect(context.destination)
    filters.reduce((a, b) => a.connect(b)).connect(level).connect(limiter).connect(undo).connect(shape).connect(wet).connect(context.destination)
    // Dernière étape seulement, car cette liaison est irréversible.
    const source = context.createMediaElementSource(video)
    source.connect(dry)
    source.connect(filters[0])
    return { dry, wet, filters, level, limiter }
  }
  const MAKEUP = 0.823 // mesuré : ce compresseur ajoute 1,69 dB
  function applyGain() {
    const video = watched
    let graph = graphs.get(video)
    let on = false
    try {
      const allowed = mix && video && video.isConnected && !video.paused &&
        !inAd && !inAdNow(playerEl()) && !video.mediaKeys && video.currentSrc &&
        new URL(video.currentSrc).origin === location.origin && window.AudioContext
      if (allowed && !context) {
        context = new AudioContext()
        context.onstatechange = applyGain
      }
      if (allowed && context.state === 'running') {
        const fresh = !graph
        if (fresh) {
          graph = buildGraph(video)
          graphs.set(video, graph)
        }
        const set = (param, value) => fresh ? (param.value = value) : param.setTargetAtTime(value, context.currentTime, 0.018)
        graph.filters.forEach((f, i) => set(f.gain, mix.eq ? mix.eq[i] : 0))
        set(graph.level.gain, 10 ** ((mix.trim + mix.db) / 20))
        if (mix.room && !graph.send) graph.send = makeRoom(context, graph.level, graph.limiter)
        if (graph.send) graph.send.gain.setTargetAtTime(mix.room, context.currentTime, 0.018)
        on = true
      }
    } catch { on = false }
    if (graph) {
      graph.dry.gain.setTargetAtTime(on ? 0 : 1, context.currentTime, 0.015)
      graph.wet.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, 0.015)
    }
    if (gainRequest != null) say('gain', { db: on ? mix.db : 0, eq: on && !!mix.eq, request: gainRequest })
  }
  function resumeGain() {
    if ((mix || graphs.has(watched)) && context && ['suspended', 'interrupted'].includes(context.state)) {
      context.resume().catch(() => {})
    }
  }
  document.addEventListener('pointerup', resumeGain, true)
  window.addEventListener('pageshow', resumeGain)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resumeGain() })

  addEventListener('message', (e) => {
    const d = e.data
    if (e.origin !== boum || e.source !== window.parent || !d || typeof d !== 'object' || d.source !== 'boum') return
    if (d.type === 'gain' && Number.isSafeInteger(d.request)) {
      gainRequest = d.request
      mix = readMix(d)
      applyGain()
      resumeGain()
    } else if (d.type === 'cfg' && d.cfg && typeof d.cfg === 'object') {
      for (const k of Object.keys(cfg)) if (k in d.cfg) cfg[k] = d.cfg[k]
      say('cfg', { cfg: { ...cfg } })
    } else if (mobile && d.type === 'pip') {
      showMini()
    } else if (mobile && d.type === 'resume-sound') {
      // Même élément média, uniquement sur le titre confirmé par Boum.
      const p = playerEl()
      const v = watched
      if (!active || inAd || !v || !p?.contains(v) || inAdNow(p) || !(d.volume > 0 && d.volume <= 100)) return
      try {
        if (!d.id || p.getVideoData?.()?.video_id !== d.id) return
        requestPlayback()
        v.volume = d.volume / 100
        v.muted = false
        if (v.paused) v.play().catch(() => {})
      } catch {}
    } else if (mobile && d.type === 'track') {
      combined = d.combined === true
      wanted = /^[a-zA-Z0-9_-]{11}$/.test(d.id) ? d.id : ''
      offered = ''
      nextOffer = Date.now() + 200
      if (wanted) offerAudio()
      // Sur les démarrages rapides la réponse arrive parfois après
      // « playing ». Trois vérifications locales au maximum, sans réseau.
      const id = wanted
      if (id && !offered) {
        for (const ms of [300, 1200, 3200]) setTimeout(() => {
          if (wanted === id && !offered && !inAd && (active || !document.hidden)) offerAudio()
        }, ms)
      }
    } else if (mobile && d.type === 'session') {
      mediaSession(d)
      smallVideo(d.eco === true)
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

  // Le bouton est-il vraiment là et cliquable ? (YouTube le met parfois en place, invisible ou
  // inactif, pendant le compte à rebours : cliquer dessus ne fait alors rien.)
  const clickable = (el) => {
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true })
    if (el.offsetParent === null) return false
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false
    }
    return true
  }

  // Mode éco de Boum : la vidéo est cachée, on demande donc la plus petite image (144p), comme avec
  // le menu ⚙ de YouTube. La piste sonore ne change pas. Rien n'est touché si l'éco n'a jamais servi.
  let small = false
  function smallVideo(on) {
    if (!on && !small) return
    const q = on ? 'tiny' : 'auto'
    try { playerEl()?.setPlaybackQualityRange?.(q, q); small = on } catch {}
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
  let originalRate = null
  let watched = null
  let skipAt = 0
  let skipSaid = false
  let adKey = ''
  let farDone = false
  let lastT = -1
  let movedAt = 0
  let stuckSaid = false

  // L’audio natif reste prioritaire. Sur les navigateurs qui laissent
  // continuer le média, conserver uniquement la session du lecteur audible.
  if (mobile) document.addEventListener('visibilitychange', (event) => {
    if (document.hidden && active && !inAd && watched && !watched.paused && !watched.muted) {
      offerAudio()
      requestPlayback()
      event.stopImmediatePropagation()
    }
  }, true)

  function normalSpeed(v) {
    if (originalRate == null) return
    try { if (v) v.playbackRate = originalRate } catch {}
    originalRate = null
  }

  // Si les données arrivent juste après un saut, reprendre dès que le
  // lecteur peut avancer à nouveau sans attendre le contrôle de secours.
  let progressTimer
  function onProgress(v) {
    if (watched !== v || !inAd || v.seeking) return
    const delay = 60 - (Date.now() - lastJump)
    clearTimeout(progressTimer)
    if (delay <= 0) tick()
    else progressTimer = setTimeout(() => {
      if (inAd && watched === v && !v.seeking) tick()
    }, delay)
  }

  const seen = new WeakSet()
  function watch(v) {
    if (watched === v) return
    normalSpeed(watched)
    watched = v
    if (mix || graphs.has(v)) applyGain()
    hideMini()
    reportMini()
    updateSoundButton()
    if (mobile) v.playsInline = true
    if (seen.has(v)) return
    seen.add(v)
    if (mobile) for (const name of ['loadedmetadata', 'enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged']) {
      v.addEventListener(name, () => { if (v === watched) reportMini() })
    }
    for (const event of ['progress', 'canplay', 'durationchange', 'seeked']) {
      v.addEventListener(event, () => onProgress(v))
    }
    for (const n of ['waiting', 'stalled', 'ended', 'seeking', 'seeked', 'emptied', 'loadedmetadata', 'playing', 'pause']) {
      v.addEventListener(n, () => {
        // Nouvelle source sans pub = le morceau : vitesse normale tout de suite.
        if (v === watched && !inAdNow(playerEl())) normalSpeed(v)
        if (v === watched && (n === 'loadedmetadata' || n === 'playing')) offerAudio()
        if (v === watched && (mix || graphs.has(v)) && ['playing', 'pause', 'emptied', 'loadedmetadata'].includes(n)) {
          applyGain()
          if (n === 'playing') resumeGain()
        }
        if (n === 'emptied' && v === watched) { adKey = ''; normalSpeed(v) }
        if (cfg.diag) say('ev', { n, t: +v.currentTime.toFixed(2), d: +(v.duration || 0).toFixed(2), rs: v.readyState })
      })
    }
  }

  function tick() {
    const p = playerEl()
    const v = p?.querySelector('video.html5-main-video') || p?.querySelector('video')
    if (v) watch(v)
    const now = Date.now()
    if (!inAdNow(p)) {
      if (inAd) {
        inAd = false
        clearTimeout(progressTimer)
        clearInterval(timer)
        timer = null
        adKey = ''
        normalSpeed(watched)
        updateSoundButton()
        say('end', { ms: now - adStart, jumps })
      }
      return
    }
    if (!inAd) {
      inAd = true
      mix = null
      if (context) applyGain()
      hideMini()
      adStart = now
      jumps = 0
      lastJump = 0
      updateSoundButton()
      say('start')
      timer = setInterval(tick, mobile ? 110 : 160)
    }

    // La réponse du nouveau titre arrive parfois APRÈS loadedmetadata.
    // Réutiliser le contrôle déjà actif pendant la pub, sans requête réseau.
    if (mobile && wanted && wanted !== offered && now >= nextOffer) {
      nextOffer = now + (now - adStart < 1500 ? 350 : 1500)
      offerAudio()
    }

    // Plusieurs pubs peuvent se suivre : chacune a sa durée.
    const key = v && isFinite(v.duration) && v.duration > 0 ? v.duration.toFixed(2) : ''
    if (key && key !== adKey) {
      adKey = key
      lastJump = 0
      skipSaid = false
      farDone = false
      stuckSaid = false
      say('ad', { d: Math.round(v.duration) })
    }

    // Bouton « Ignorer » (seulement si Boum le demande, pour les tests : YouTube ignore ce clic).
    const all = cfg.skip || cfg.diag ? [...p.querySelectorAll(SKIP)] : []
    const btn = all.find(clickable)
    if (cfg.skip && btn && now - skipAt > 500) {
      skipAt = now
      btn.click()
      if (!skipSaid) { skipSaid = true; say('skip', { d: v && Math.round(v.duration) }) }
    }
    if (!v || v.seeking || !isFinite(v.duration) || v.duration <= 0) return

    // Pub figée (rien ne bouge depuis 2 s alors qu'elle n'est pas en pause) : on le signale.
    if (Math.abs(v.currentTime - lastT) > 0.01 || v.paused) { lastT = v.currentTime; movedAt = now; stuckSaid = false }
    else if (now - movedAt > 2000 && !stuckSaid) {
      stuckSaid = true
      say('stuck', { d: Math.round(v.duration), t: +v.currentTime.toFixed(2), rs: v.readyState })
    }

    // On avance la pub jusqu'à la fin de ce qui est chargé. YouTube charge la suite aussitôt
    // (il voit qu'il n'a plus rien d'avance) ; on recommence jusqu'à la fin.
    if (cfg.rate && v.playbackRate !== cfg.rate) {
      if (originalRate == null) originalRate = v.playbackRate
      try { v.playbackRate = cfg.rate } catch {
        // Certains navigateurs refusent les vitesses élevées.
        if (cfg.rate) {
          cfg.rate = cfg.rate > 8 ? 8 : cfg.rate > 4 ? 4 : 0
          if (cfg.rate) try { v.playbackRate = cfg.rate } catch {}
        }
      }
    }
    let end = Math.min(v.duration, loadedEnd(v))
    // Certains téléphones ont déjà chargé la fin dans une plage séparée.
    // Ne jamais sauter dans un trou ni demander de données supplémentaires.
    if (mobile && v.buffered.length > 1) {
      const last = v.buffered.length - 1
      const tail = Math.min(v.duration, v.buffered.end(last))
      if (tail >= v.duration - 0.1 && tail - cfg.margin > v.buffered.start(last) + 0.2) end = Math.max(end, tail)
    }
    // Si le téléphone autorise une avance au-delà du tampon, éviter de
    // charger chaque segment. Garder six secondes de marge pour la transition.
    // Une seule tentative par pub, puis retour aux plages déjà chargées.
    if (cfg.jump && cfg.far > 0 && !farDone && v.currentTime > 0.2) {
      let target = v.duration - end > cfg.far + 15 ? v.duration - cfg.far : 0
      if (mobile && v.duration - end > 12) {
        const tail = v.duration - 6
        for (let i = 0; i < v.seekable.length; i++) {
          if (v.seekable.start(i) <= tail && v.seekable.end(i) >= tail) { target = tail; break }
        }
      }
      if (target > v.currentTime) {
        farDone = true
        lastJump = now
        jumps++
        try { v.currentTime = target } catch { return }
        say('far', { d: Math.round(v.duration), to: +target.toFixed(1) })
        return
      }
    }
    const target = end - cfg.margin
    if (cfg.jump && target > v.currentTime + 0.5 && now - lastJump >= 60) {
      lastJump = now
      jumps++
      try { v.currentTime = target } catch { return }
      say('jump', { d: Math.round(v.duration), to: +target.toFixed(1) })
    }
    if (cfg.diag) {
      say('diag', {
        t: +v.currentTime.toFixed(2), d: +v.duration.toFixed(2), be: +end.toFixed(2), rs: v.readyState, ns: v.networkState,
        p: v.paused, e: v.ended, r: v.playbackRate, cls: [...p.classList].filter((c) => /mode|^ad-/.test(c)).join(' '),
        sk: all.length + '/' + (btn ? 1 : 0) + (all[0] ? ' ' + (all[0].textContent || '').trim().slice(0, 20) : '')
      })
    }
  }

  // Aucun balayage périodique hors pub. Le lecteur signale une pub par sa
  // classe CSS. Un chargement de média permet de retrouver un lecteur remplacé.
  let timer = null
  let player = null
  const observer = new MutationObserver(tick)
  function attach() {
    const p = playerEl()
    if (p !== player) {
      observer.disconnect()
      player = p
      if (p) observer.observe(p, { attributes: true, attributeFilter: ['class'] })
    }
    tick()
  }
  const start = () => {
    say('hello', { ver: VER })
    document.addEventListener('loadstart', attach, true)
    document.addEventListener('loadedmetadata', attach, true)
    attach()
    if (!player) {
      const initial = new MutationObserver(() => {
        if (playerEl()) { initial.disconnect(); attach() }
      })
      initial.observe(document.documentElement, { childList: true, subtree: true })
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
