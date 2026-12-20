import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium, firefox, webkit } from 'playwright'

const server = await createServer({ server: { host: '127.0.0.1', port: 5173, strictPort: true, hmr: false } })
const engine = process.env.BROWSER || 'chromium'
const ios = engine === 'webkit'
const origin = 'http://localhost:5173'
let browser
before(async () => {
  await server.listen()
  browser = await ({ chromium, firefox, webkit })[engine].launch({
    firefoxUserPrefs: engine === 'firefox' ? { 'media.peerconnection.ice.loopback': true } : undefined,
    executablePath: engine === 'chromium' ? process.env.CHROMIUM_PATH : undefined
  })
})
after(async () => { await browser?.close(); await server.close() })

// Vraie iframe d'une autre origine, contenu local. Aucune clé, aucun compte ni réseau externe.
const script = readFileSync('public/boum.user.js', 'utf8')
const embed = `<html><body><div class="html5-video-player"><video></video></div>
  <script>
    const v = document.querySelector('video')
    window.pip = false
    v.webkitSupportsPresentationMode = () => true
    v.webkitSetPresentationMode = () => { window.pip = true }
    v.requestPictureInPicture = async () => { window.pip = true }
    Object.defineProperties(v, {
      duration: { value: 40 },
      buffered: { value: { length: 1, start: () => 0, end: () => 40 } }
    })
    window.actions = {}
    Object.defineProperty(navigator, 'mediaSession', { value: {
      setActionHandler: (name, fn) => actions[name] = fn
    } })
  </script><script>${script}</script></body></html>`

async function setup(t) {
  const page = await browser.newPage({
    userAgent: ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
      : 'Mozilla/5.0 (Android 14; Mobile) Gecko/123.0 Firefox/123.0',
    viewport: { width: 390, height: 844 }, hasTouch: true
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  page.setDefaultTimeout(12000)
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      if (url.pathname === '/test') return route.fulfill({ contentType: 'text/html', body: '<button>Lecture</button>' })
      return route.continue()
    }
    if (url.host === 'www.youtube.com') return route.fulfill({ contentType: 'text/html', body: embed })
    return route.abort()
  })
  await page.goto(origin + '/test')
  await page.evaluate(async () => {
    window.store = await import('/src/lib/store.js')
    window.p = await import('/src/lib/player.js')
    window.yt = await import('/src/lib/youtube.js')
    store.settings.value = { ...store.settings.value, ytKey: 'fixture', autoplay: false, skipIntros: false }
    window.events = []
    window.peak = 0
    yt.ytReady.subscribe((r) => {
      peak = Math.max(peak, Object.values(r).filter((state) => ['loading', 'ad'].includes(state)).length)
    })
    window.YT = { Player: class {
      constructor(id, opts) {
        this.events = opts.events
        this.frame = document.createElement('iframe')
        this.frame.src = 'https://www.youtube.com/embed/' + id
        document.getElementById(id).replaceWith(this.frame)
        this.frame.onload = () => opts.events.onReady()
      }
      getIframe() { return this.frame }
      loadVideoById({ videoId }) { this.id = videoId; this.t = 0; events.push(videoId); this.playVideo() }
      state(n) { this.st = n; this.events.onStateChange({ data: n }) }
      playVideo() { this.state(1) }
      pauseVideo() { this.state(2) }
      stopVideo() { this.state(-1) }
      seekTo(n) { this.t = n }
      getCurrentTime() { if (this.st === 1) this.t += 0.4; return this.t }
      getDuration() { return 200 }
      getPlayerState() { return this.st }
      getVideoData() { return { video_id: this.id } }
      mute() { this.muted = true }
      unMute() { this.muted = false }
      setVolume() {}
    } }
    window.active = () => __boumYt.slots[__boumYt.cur()].player
    window.list = Array.from({ length: 9 }, (_, i) => ({
      id: 'dz:' + i, src: 'deezer', yt: 'video' + i, ytv: 2, artist: 'Boum', title: 'Titre ' + i, duration: 200
    }))
    // Extrait WAV local de 10 s, lu par le véritable élément audio.
    const wav = new Uint8Array(80044)
    const view = new DataView(wav.buffer)
    const str = (at, s) => wav.set(new TextEncoder().encode(s), at)
    str(0, 'RIFF'); str(8, 'WAVEfmt '); str(36, 'data')
    for (const [at, n] of [[4, 80036], [16, 16], [20, 65537], [24, 8000], [28, 8000], [32, 524289], [40, 80000]]) view.setUint32(at, n, true)
    for (let i = 44; i < wav.length; i++) wav[i] = 128 + Math.round(14 * Math.sin(i * 2 * Math.PI * 440 / 8000))
    window.preview = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
    list.forEach((track) => { track.preview = preview })
    document.querySelector('button').onclick = () => p.playList(list)
  })
  return page
}

test('Cinq suivants, deux chargements, quatre sauts sans nouvelle vidéo ni extrait', async (t) => {
  const page = await setup(t)
  assert.equal(await page.evaluate(() => p.prepCount()), 5)
  await page.evaluate(() => {
    window.prepared = {}
    document.querySelector('button').addEventListener('click', () => { window.began = performance.now() }, true)
    yt.ytReady.subscribe((states) => {
      for (const [id, state] of Object.entries(states)) {
        if (state === 'ready') prepared[id] ??= Math.round(performance.now() - began)
      }
    })
  })
  await page.click('button')
  await page.waitForFunction(() => p.readyAhead.value === 5)
  assert.deepEqual(await page.evaluate(() => [peak, events.length, __boumYt.slots.length]), [2, 6, 6])
  t.diagnostic('Depuis le clic (ms, lecteur simulé) ' + JSON.stringify(await page.evaluate(() => prepared)))
  const skips = []
  for (let i = 1; i <= 4; i++) {
    const result = await page.evaluate(async () => {
      await p.next()
      return [active().id, active().muted, __boum.cover(), p.waiting.value, events.length]
    })
    assert.deepEqual(result, ['video' + i, false, false, false, 6])
    skips.push(await page.evaluate(() => Math.round(p.lastStart.value.full)))
  }
  t.diagnostic('Bascule vers les lecteurs déjà prêts (ms) ' + skips.join(', '))
  await page.evaluate(() => p.setPrepCount(0))
  await page.waitForFunction(() => Object.keys(yt.ytReady.value).length === 0)
})

test('Pub de 40 s, extrait immédiat, retour au titre puis pause depuis l’iframe', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    p.setPrepCount(0)
    store.settings.value = { ...store.settings.value, ytVideo: true }
    window.__boumAdHold = true
  })
  await page.click('button')
  await page.waitForFunction(() => yt.ytExtVer.value && __boum.cover() && !__boum.audio.paused && active()?.id)
  const frame = page.frames().find((f) => f.url().includes('/embed/'))
  await frame.evaluate(() => v.parentElement.classList.add('ad-showing'))
  await frame.waitForFunction(() => v.currentTime > 39, null, { timeout: 5000 })
  await page.waitForFunction(() => yt.ytAd.value)
  assert.equal(await frame.evaluate(() => v.playbackRate), 12)
  await frame.evaluate(() => v.parentElement.classList.remove('ad-showing'))
  await page.evaluate(() => { window.__boumAdHold = false })
  await page.waitForFunction(() => !__boum.cover() && !active().muted && __boum.audio.paused)
  assert.equal(await frame.evaluate(() => v.playbackRate), 1)
  const { preview, full } = await page.evaluate(() => p.lastStart.value)
  t.diagnostic(`Extrait WAV local en ${Math.round(preview)} ms, morceau simulé en ${Math.round(full)} ms`)
  assert.ok(preview != null && preview < full && full < 5000)
  await frame.evaluate(() => document.querySelector('button').click())
  assert.equal(await frame.evaluate(() => window.pip), true)
  await frame.evaluate(() => actions.pause({}))
  await page.waitForFunction(() => !p.playing.value)
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
})

test('Sans vidéo, l’extrait reste en lecture. Un fichier importé passe en priorité.', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => { list = [{ ...list[0], yt: '-' }] })
  await page.click('button')
  await page.waitForFunction(() => p.mode.value === 'preview' && __boum.audio.currentTime > 0)
  await page.evaluate(async () => {
    await store.saveBlob(list[0].id, await (await fetch(preview)).blob())
    p.replay()
  })
  await page.waitForFunction(() => p.mode.value === 'file' && !__boum.audio.paused)
  assert.deepEqual(await page.evaluate(() => events), [])
})

test('Un extrait Deezer reçu après un changement de titre ne reprend pas la main', async (t) => {
  const page = await setup(t)
  let respond
  const requested = new Promise((resolve) => {
    page.route('https://api.deezer.com/**', (route) => {
      const callback = new URL(route.request().url()).searchParams.get('callback')
      respond = () => route.fulfill({
        contentType: 'application/javascript', body: `${callback}({preview: 'https://example.invalid/retard.mp3'})`
      })
      resolve()
    })
  })
  await page.evaluate(() => {
    p.setPrepCount(0)
    window.__boumAdHold = true
    list[0].preview = ''
  })
  await page.click('button')
  await requested
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => active()?.id === 'video1' && !__boum.audio.paused)
  await respond()
  await page.waitForFunction(() => !document.querySelector('script[src*="api.deezer.com"]'))
  assert.equal(await page.evaluate(() => __boum.audio.src === preview && p.current.value.id === 'dz:1'), true)
})

test('Un site étranger ne peut pas activer le script', async (t) => {
  const page = await setup(t)
  await page.route('http://localhost:51730/**', (route) => route.fulfill({
    contentType: 'text/html', body: '<iframe src="https://www.youtube.com/embed/test"></iframe>'
  }))
  await page.goto('http://localhost:51730/test')
  const frame = page.frames().find((f) => f.url().includes('/embed/'))
  assert.equal(await frame.evaluate(() => document.documentElement.hasAttribute('data-boum-pubs')), false)
})

test('Le lien familial remplace un échec local, sans clé ni crédit, y compris dans une playlist', async (t) => {
  const page = await setup(t)
  const requests = []
  page.on('request', (req) => { if (req.url().includes('googleapis.com/youtube')) requests.push(req.url()) })
  await page.evaluate(async () => {
    window.sync = await import('/src/lib/sync.js')
    store.settings.value = { ...store.settings.value, ytKey: '' }
    list = list.slice(0, 3).map((t) => ({ ...t, yt: '-' }))
    store.upsertTrack(list[0])
    sync.famVideos.value = { 'dz:0': 'parMonPere0' }
    store.setSharedPlaylists([{ id: 'fam', name: 'Famille', tracks: list }])
    list = store.playlistTracks(store.playlists.value.fam)
  })
  await page.click('button')
  await page.waitForFunction(() => active()?.id === 'parMonPere0' && !active().muted)
  assert.equal(await page.evaluate(() => p.excerptOnly(list[0])), false)
  await page.evaluate(() => {
    const d = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
    localStorage.setItem('boum-quota:ixture', JSON.stringify({ d, s: 100, out: d }))
    store.settings.value = { ...store.settings.value, ytKey: 'fixture' }
    sync.famVideos.value = { ...sync.famVideos.value, 'dz:1': 'parMonPere1' }
  })
  assert.equal(await page.evaluate(() => yt.searchesOut()), true)
  await page.waitForFunction(() => p.readyAhead.value === 1)
  await page.evaluate(() => p.next())
  assert.deepEqual(await page.evaluate(() => [active().id, __boum.cover(), active().muted]), ['parMonPere1', false, false])
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.mode.value === 'preview' && __boum.audio.currentTime > 0)
  assert.deepEqual(requests, [])
  assert.equal(await page.evaluate(() => {
    store.upsertTrack({ ...list[1], ytBad: 'parMonPere1' })
    return yt.knownVideo(list[1])
  }), null)
})

test('Un refus de réactivation du son garde l’extrait et propose un geste de reprise', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountControls } = await import('/tests/ui-fixture.jsx')
    mountControls()
    p.setPrepCount(0)
    window.allowSound = false
    YT.Player.prototype.isMuted = function () { return this.muted }
    YT.Player.prototype.unMute = function () { if (allowSound) this.muted = false }
  })
  await page.click('button')
  await page.waitForFunction(() => yt.ytNeedsTap.value && __boum.audio.currentTime > 0)
  assert.deepEqual(await page.evaluate(() => [active().muted, __boum.audio.muted, __boum.audio.volume, p.lastStart.value]), [true, false, 1, null])
  await page.evaluate(() => { window.allowSound = true })
  await page.getByText('Activer le son').click()
  await page.waitForFunction(() => !active().muted && !__boum.cover() && !yt.ytNeedsTap.value)
  assert.equal(await page.evaluate(() => __boum.audio.paused), true)
})

test('Audio seul enchaîne les fichiers dans la file sans lancer de vidéo', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { attachFile } = await import('/src/lib/sources/local.js')
    const blob = await (await fetch(preview)).blob()
    await attachFile(list[0], new File([blob], 'perso.wav', { type: blob.type }))
    await store.saveBlob(list[2].id, blob)
    store.settings.value = { ...store.settings.value, autoplay: true }
    document.querySelector('button').onclick = () => p.playList(list, 0, { audioOnly: true })
  })
  await page.click('button')
  await page.waitForFunction(() => p.mode.value === 'file' && __boum.audio.currentTime > 0.2)
  await page.evaluate(() => {
    window.firstAudio = __boum.audio
    firstAudio.currentTime = firstAudio.duration - 0.15
  })
  await page.waitForFunction(() => p.current.value.id === 'dz:2' && !__boum.audio.paused && __boum.audio.currentTime > 0.1 && __boum.audio.currentTime < 5)
  assert.deepEqual(await page.evaluate(() => [__boum.audio === firstAudio, __boum.audio.volume, __boum.audio.muted, p.mode.value, events]), [true, 1, false, 'file', []])
})

async function transferSetup(page, send) {
  await page.evaluate(async (send) => {
    window.sync = await import('/src/lib/sync.js')
    sync.user.value = { uid: 'compte-a' }
    sync.family.value = { state: 'member' }
    window.transfer = await import('/src/lib/transfer.js')
    store.upsertTrack(list[0])
    store.upsertTrack(list[1])
    window.blob = await (await fetch(preview)).blob()
    if (send) {
      await store.saveBlob(list[0].id, new Blob(Array(12).fill(blob), { type: blob.type }))
      await store.saveBlob(list[1].id, blob)
    }
    window.signal = new AbortController().signal
  }, send)
}

test('Paquet .boum limité au même compte, vérifié et sans doublons', async (t) => {
  const page = await setup(t)
  await transferSetup(page, true)
  const results = await page.evaluate(async () => {
    const pack = await transfer.makePack()
    const read = (file) => transfer.readPack(file, () => {}, signal).catch(() => 'refus')
    await store.deleteBlob(list[0].id)
    sync.user.value = { uid: 'autre' }
    const denied = await read(pack)
    sync.user.value = { uid: 'compte-a' }
    const truncated = await read(pack.slice(0, -1))
    const count = await read(pack)
    return [denied, truncated, count, await read(pack), (await store.getBlob(list[0].id)).size]
  })
  assert.deepEqual(results, ['refus', 'refus', 1, 0, 960528])
})

test('Deux navigateurs transfèrent par WebRTC uniquement les fichiers manquants', { skip: engine === 'webkit', timeout: 40000 }, async (t) => {
  const sender = await setup(t)
  const receiver = await setup(t)
  await transferSetup(sender, true)
  await transferSetup(receiver, false)
  // Seul le rendez-vous Firestore est simulé. Le canal et les deux bases sont réels.
  let offer, answer
  const received = new Promise((resolve) => { answer = resolve })
  await sender.exposeFunction('publish', (sdp) => { offer = sdp })
  await sender.exposeFunction('awaitAnswer', () => received)
  await receiver.exposeFunction('readOffer', () => offer)
  await receiver.exposeFunction('accept', (sdp) => { answer(sdp) })
  await sender.evaluate(() => {
    window.sending = transfer.exchange({ signal, progress: (_, code) => { if (code) window.pin = code }, roomFor: () => ({
      publish, listen(fn) { awaitAnswer().then(fn); return () => {} }, clear() {}
    }) }).catch((e) => window.problem = e.message)
  })
  await sender.waitForFunction(() => window.pin || window.problem)
  const error = await sender.evaluate(() => window.problem)
  if (error?.includes('ne propose pas de connexion locale')) {
    t.skip('Aucun candidat réseau WebRTC sur ce navigateur de test.')
    return
  }
  assert.equal(error, undefined)
  const pin = await sender.evaluate(() => window.pin)
  assert.match(pin, /^\d{8}$/)
  const n = await receiver.evaluate(async (code) => {
    await store.saveBlob(list[1].id, new Blob(['déjà ici'], { type: 'audio/mpeg' }))
    return transfer.exchange({ signal, code, progress: () => {}, roomFor: () => ({
      read: readOffer, async accept(_, sdp) { await accept(sdp); await new Promise((r) => setTimeout(r, 200)) }
    }) })
  }, pin)
  assert.equal(n, 1)
  assert.equal(await sender.evaluate(() => sending), 1)
  assert.deepEqual(await receiver.evaluate(async () => {
    const bytes = new Uint8Array(await (await store.getBlob(list[0].id)).arrayBuffer())
    const original = new Uint8Array(await blob.arrayBuffer())
    return [bytes.length, bytes.every((v, i) => v === original[i % original.length]), await (await store.getBlob(list[1].id)).text()]
  }), [960528, true, 'déjà ici'])
})

test('Une recherche YouTube explicite profite à un second membre sans clé', async (t) => {
  const page = await setup(t)
  const paths = []
  await page.route('https://www.googleapis.com/youtube/v3/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop()
    paths.push(path)
    return route.fulfill({ json: { items: path === 'search' ? [{
      id: { videoId: 'Famille1234' }, snippet: { title: 'Une chanson', channelTitle: 'Boum' }
    }] : [] } })
  })
  const result = await page.evaluate(async () => {
    const data = {}
    const cache = { read: (id) => data[id], publish: (id, value) => { data[id] = value } }
    const a = await yt.searchAll('Ma recherche', cache)
    store.settings.value = { ...store.settings.value, ytKey: '' }
    const b = await yt.searchAll('  ma   RECHERCHE ', cache)
    return [a[0].yt, b[0].yt, JSON.stringify(data).includes('Ma recherche')]
  })
  assert.deepEqual(paths, ['search', 'videos'])
  assert.deepEqual(result, ['Famille1234', 'Famille1234', false])
})

test('Arrière-plan retrouve le lien familial et bascule sur le flux Audius choisi', async (t) => {
  const page = await setup(t)
  const bytes = await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch(preview)).arrayBuffer())))
  await page.route('https://api.audius.co/**', (route) => {
    if (route.request().url().includes('tracks/search')) return route.fulfill({ json: {
      data: [{ id: 'song', title: 'Version audio', duration: 10, user: { name: 'Boum' } }]
    } })
    // Safari sonde les deux premiers octets avant de demander le flux.
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1
    const headers = { 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${bytes.length}`
    return route.fulfill({ status: range ? 206 : 200, headers, contentType: 'audio/wav', body: Buffer.from(bytes.slice(start, end + 1)) })
  })
  await page.evaluate(async () => {
    const sync = await import('/src/lib/sync.js')
    sync.famVideos.value = { 'dz:0': 'Famille1234' }
    p.setPrepCount(0)
  })
  await page.click('button')
  await page.waitForFunction(() => active()?.id === 'Famille1234' && !active().muted)
  await page.evaluate(async () => { (await import('/tests/ui-fixture.jsx')).openBackground() })
  const link = page.locator('a[href*="www.youtube.com/watch"]')
  assert.match(await link.getAttribute('href'), /watch\?v=Famille1234/)
  await page.getByText('Chercher sur Audius · sans crédit').click()
  await page.getByText('Version audio').click()
  await page.waitForFunction(() => p.mode.value === 'stream' && (__boum.audio.currentTime > 0 || __boum.audio.error))
  assert.equal(await page.evaluate(() => __boum.audio.error?.message || null), null)
  assert.deepEqual(await page.evaluate(() => [
    p.hasDirectAudio(p.current.value), p.audioMatch(p.current.value), yt.ytVisible.value, __boum.audio.muted
  ]), [true, 'au:song', false, false])
})

test('Le diagnostic sonore produit deux notes audibles et une amorce finie', async (t) => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const { makeTone } = await import('/src/lib/audio-check.js')
    const ctx = new OfflineAudioContext(1, 16000, 16000)
    const b = await ctx.decodeAudioData(await makeTone(true).arrayBuffer())
    const samples = b.getChannelData(0)
    const primer = await ctx.decodeAudioData(await makeTone(false).arrayBuffer())
    return [b.duration, samples.slice(0, 8000).some(x => x > 0.1), samples.slice(8000).some(x => x > 0.1), primer.duration < 0.1, primer.getChannelData(0).every(x => x === 0)]
  })
  assert.deepEqual(result, [1, true, true, true, true])
})
