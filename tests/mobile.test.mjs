import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium, firefox, webkit } from 'playwright'

const port = Number(process.env.BOUM_TEST_PORT || 5173)
const server = await createServer({ cacheDir: 'node_modules/.vite-' + port, server: { host: '127.0.0.1', port, strictPort: true, hmr: false } })
const engine = process.env.BROWSER || 'chromium'
const ios = engine === 'webkit'
const origin = 'http://localhost:' + port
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
const script = readFileSync('public/boum.user.js', 'utf8').replace('http://localhost:5173', origin)
const embed = `<html><meta charset="utf-8"><body><div class="html5-video-player"><video></video></div>
  <script>
    const v = document.querySelector('video')
    Object.defineProperties(v, {
      duration: { value: 40 },
      buffered: { value: { length: 1, start: () => 0, end: () => 40 } }
    })
    window.actions = {}
    Object.defineProperty(navigator, 'mediaSession', { value: {
      setActionHandler: (name, fn) => actions[name] = fn
    } })
  </script><script>${script}</script></body></html>`

async function setup(t, desktop = false, iphone = ios, more = {}) {
  const page = await browser.newPage({
    userAgent: desktop ? 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131' : iphone ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
      : 'Mozilla/5.0 (Android 14; Mobile) Gecko/123.0 Firefox/123.0',
    viewport: desktop ? { width: 1400, height: 900 } : { width: 390, height: 844 }, hasTouch: !desktop, ...more
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  page.setDefaultTimeout(12000)
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      if (url.pathname === '/test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><button>Lecture</button>' })
      return route.continue()
    }
    if (url.host === 'www.youtube.com') return route.fulfill({ contentType: 'text/html', body: embed })
    return route.abort()
  })
  await page.addInitScript(() => Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } }))
  await page.goto(origin + '/test')
  await page.evaluate(async () => {
    window.store = await import('/src/lib/store.js')
    window.p = await import('/src/lib/player.js')
    p.setVolume(0)
    window.yt = await import('/src/lib/youtube.js')
    store.settings.value = { ...store.settings.value, ytKey: 'fixture', autoplay: false, skipIntros: false }
    window.events = []
    window.previews = 0
    __boum.audio.addEventListener('play', () => { if (__boum.audio.src === preview) previews++ })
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

test('Lecture à la demande sans extrait ni vidéo visible, même après quatre sauts rapides', async (t) => {
  const page = await setup(t)
  await page.click('button')
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  t.diagnostic('Premier titre simulé en ' + Math.round(await page.evaluate(() => p.lastStart.value.full)) + ' ms')
  assert.deepEqual(await page.evaluate(() => [events[0], __boumYt.slots.length, navigator.audioSession.type]), ['video0', 2, 'playback'])
  await page.evaluate(() => {
    window.flash = false
    const host = document.getElementById('yt-host')
    new MutationObserver(() => {
      if (host.matches('.tap, .docked')) flash = true
    }).observe(host, { attributes: true })
    for (let i = 0; i < 4; i++) p.next()
  })
  await page.waitForFunction(() => p.playing.value && active().id === 'video4')
  assert.deepEqual(await page.evaluate(() => [events.filter(x => ['video2','video3','video4'].includes(x)), previews, flash, active().muted]), [['video4'], 0, false, false])
})

test('À suivre défile jusqu’au dernier titre sans recouvrir les commandes', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountPlayer } = await import('/tests/ui-fixture.jsx')
    p.queue.value = Array.from({ length: 30 }, (_, i) => ({ ...list[0], id: 'dz:' + i, title: 'Un très long titre de chanson avec beaucoup de mots ' + i }))
    p.qi.value = 0
    p.nowOpen.value = true
    mountPlayer()
  })
  await page.getByRole('button', { name: 'File d’attente' }).click()
  await page.waitForSelector('.np-panel .qrow')
  if (engine === 'chromium') {
    // Un geste tactile doit défiler dans la liste sans abaisser le grand lecteur.
    const session = await page.context().newCDPSession(page)
    const panel = page.locator('.np-panel')
    await panel.waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('.np').getBoundingClientRect().top < 1)
    const box = await panel.boundingBox()
    const touch = (type, fraction) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: fraction ? [{ x: box.x + box.width / 2, y: box.y + box.height * fraction }] : []
    })
    await touch('touchStart', 0.85)
    for (const fraction of [0.7, 0.55, 0.4, 0.25]) await touch('touchMove', fraction)
    await touch('touchEnd')
    await page.waitForFunction(() => document.querySelector('.np-panel').scrollTop > 30)
    assert.equal(await page.evaluate(() => p.nowOpen.value), true)
    await session.detach()
  }
  for (const [width, height] of [[390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height })
    const result = await page.evaluate(() => {
      const panel = document.querySelector('.np-panel')
      const blocks = ['.np-mini-head', '.np-panel', '.np-scrub', '.np-controls', '.np-bottom']
        .map((selector) => document.querySelector(selector).getBoundingClientRect()).filter((r) => r.height)
      panel.scrollTop = panel.scrollHeight
      const end = document.querySelector('.qrow:last-child').getBoundingClientRect()
      const box = panel.getBoundingClientRect()
      const reachable = panel.scrollTop > 0 && end.bottom <= box.bottom + 1 && end.top >= box.top - 1
      panel.scrollTop = 0
      return [getComputedStyle(panel).overflowY, reachable, panel.scrollTop,
        blocks.every((b, i) => b.right <= innerWidth && (!i || blocks[i - 1].bottom <= b.top + 1)),
        panel.scrollWidth <= panel.clientWidth]
    })
    assert.deepEqual(result, ['auto', true, 0, true, true], width + '×' + height)
  }
})

test('Clip activé, la pochette revient pendant le changement et la file reste accessible', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountPlayer } = await import('/tests/ui-fixture.jsx')
    store.settings.value = { ...store.settings.value, ytVideo: true }
    p.nowOpen.value = true
    mountPlayer()
    p.playList(list)
  })
  await page.waitForSelector('#yt-host.docked')
  await page.evaluate(() => {
    window.__boumAdHold = true
    p.playList([list[4]], 0, { now: true })
  })
  await page.waitForSelector('.np .np-art')
  assert.equal(await page.evaluate(() => !!document.querySelector('#yt-host.ghost') && active().muted), true)
  await page.evaluate(() => { window.__boumAdHold = false })
  await page.waitForSelector('#yt-host.docked')
  await page.getByRole('button', { name: 'File d’attente' }).click()
  await page.waitForSelector('.np-panel .qrow')
  await page.waitForSelector('#yt-host.ghost', { state: 'attached' })
  assert.equal(await page.evaluate(() => previews), 0)
})

test('Pub de 40 s, attente silencieuse, passage au titre puis pause depuis l’iframe', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    store.settings.value = { ...store.settings.value, ytVideo: true }
    window.__boumAdHold = true
  })
  await page.click('button')
  await page.waitForFunction(() => yt.ytExtVer.value && active()?.id)
  const frame = page.frames().find((f) => f.url().includes('/embed/'))
  await frame.evaluate(() => v.parentElement.classList.add('ad-showing'))
  await frame.waitForFunction(() => v.currentTime > 39, null, { timeout: 5000 })
  await page.waitForFunction(() => yt.ytAd.value)
  assert.deepEqual(await frame.evaluate(() => [v.playbackRate, navigator.audioSession.type, v.playsInline]), [16, 'playback', true])
  assert.deepEqual(await page.evaluate(() => [
    __boum.audio.paused, previews, yt.ytContent.value, p.loading.value, document.querySelector('#yt-host').classList.contains('ghost')
  ]), [true, 0, false, true, true])
  await frame.evaluate(() => v.parentElement.classList.remove('ad-showing'))
  await page.evaluate(() => { window.__boumAdHold = false })
  await page.waitForFunction(() => yt.ytContent.value && !active().muted && __boum.audio.paused)
  assert.equal(await frame.evaluate(() => v.playbackRate), 1)
  const { full } = await page.evaluate(() => p.lastStart.value)
  t.diagnostic('Morceau simulé après pub en ' + Math.round(full) + ' ms')
  assert.ok(full > 0 && full < 5000)
  assert.equal(await frame.evaluate(() => document.querySelector('button')), null)
  await frame.evaluate(() => actions.pause({}))
  await page.waitForFunction(() => !p.playing.value)
  assert.equal(await page.evaluate(() => events.filter(x => x === 'video0').length), 1)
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
    list[0].yt = '-'
    list[0].preview = ''
  })
  await page.click('button')
  await requested
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => active()?.id === 'video1' && p.playing.value)
  await respond()
  await page.waitForFunction(() => !document.querySelector('script[src*="api.deezer.com"]'))
  assert.equal(await page.evaluate(() => __boum.audio.paused && p.current.value.id === 'dz:1' && !previews), true)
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
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && active()?.id === 'parMonPere1')
  assert.deepEqual(await page.evaluate(() => [previews, active().muted]), [0, false])
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.mode.value === 'preview' && __boum.audio.currentTime > 0)
  assert.deepEqual(requests, [])
  assert.equal(await page.evaluate(() => {
    store.upsertTrack({ ...list[1], ytBad: 'parMonPere1' })
    return yt.knownVideo(list[1])
  }), null)
})

test('Un refus de réactivation du son propose un geste de reprise', async (t) => {
  const page = await setup(t)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }))
  await page.evaluate(async () => {
    const { mountControls } = await import('/tests/ui-fixture.jsx')
    mountControls()
    // Seule l’API du faux lecteur doit croire que le volume est non nul.
    yt.ytVolume(1)
    window.allowSound = false
    YT.Player.prototype.isMuted = function () { return this.muted }
    YT.Player.prototype.unMute = function () { if (allowSound) this.muted = false }
  })
  await page.click('button')
  await page.waitForFunction(() => yt.ytNeedsTap.value && __boum.audio.paused)
  assert.equal(await page.evaluate(() => document.querySelector('#yt-host').classList.contains('ghost')), true)
  assert.deepEqual(await page.evaluate(() => [active().muted, __boum.audio.muted, __boum.audio.volume, p.lastStart.value]), [true, false, 0, null])
  await page.evaluate(() => { window.allowSound = true })
  await page.getByText('Activer le son').click()
  await page.waitForFunction(() => !active().muted && !yt.ytNeedsTap.value)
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
  assert.deepEqual(await page.evaluate(() => [__boum.audio === firstAudio, __boum.audio.volume, __boum.audio.muted, p.mode.value, events]), [true, 0, false, 'file', []])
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
  })
  await page.click('button')
  await page.waitForFunction(() => active()?.id === 'Famille1234' && !active().muted)
  await page.evaluate(async () => { (await import('/tests/ui-fixture.jsx')).openBackground() })
  const link = page.locator('a[href^="https://www.youtube.com/watch?"]')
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

test('Crédits disponibles, un ancien échec est réessayé et le résultat est réutilisé', async (t) => {
  const page = await setup(t)
  const paths = []
  await page.route('https://www.googleapis.com/youtube/v3/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop()
    paths.push(path)
    return route.fulfill({ json: { items: ['Refus111111', 'Chanson1234'].map((id, i) => ({
      id: path === 'search' ? { videoId: id } : id,
      snippet: { title: 'Titre 0', channelTitle: 'Boum - Topic' },
      status: { embeddable: i === 1 }, contentDetails: { duration: 'PT3M20S' }
    })) } })
  })
  await page.evaluate(() => {
    list[0].yt = '-'
    store.upsertTrack(list[0])
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value && active()?.id === 'Chanson1234')
  assert.deepEqual(await page.evaluate(async () => [previews, p.excerptOnly(list[0]), await yt.findVideo(list[0])]), [0, false, 'Chanson1234'])
  assert.deepEqual(paths, ['search', 'videos'])
})

test('Un fichier illisible bascule sur le titre YouTube connu sans changer de piste', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await store.saveBlob(list[0].id, new Blob(['invalide'], { type: 'audio/wav' }))
    store.settings.value = { ...store.settings.value, autoplay: true }
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value && active()?.id === 'video0')
  assert.deepEqual(await page.evaluate(() => [p.qi.value, events, previews, yt.ytQuota.value.s]), [0, ['video0'], 0, 0])
})

test('Extrait expiré, renouvellement Deezer et aucune avance automatique', async (t) => {
  const page = await setup(t)
  let calls = 0
  await page.route('https://api.deezer.com/track/**', (route) => {
    calls++
    const cb = new URL(route.request().url()).searchParams.get('callback')
    return route.fulfill({ contentType: 'application/javascript', body: cb + '({preview: window.preview})' })
  })
  await page.evaluate(() => {
    store.settings.value = { ...store.settings.value, ytKey: '', autoplay: true }
    list[0].yt = '-'
    list[0].preview = 'https://example.invalid/expire.mp3'
    p.playList(list)
  })
  await page.waitForFunction(() => __boum.audio.currentTime > 0.1 && p.playing.value)
  assert.deepEqual(await page.evaluate(() => [p.qi.value, __boum.audio.src === preview, p.mode.value,
    events.filter(x => x !== 'video1')]), [0, true, 'preview', []]) // le suivant peut déjà se préparer
  assert.equal(calls, 1)
})

test('Une version refusée utilise une alternative déjà connue sans crédit ni modification familiale', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    window.sync = await import('/src/lib/sync.js')
    sync.famVideos.value = { 'dz:0': 'video0' }
    list[0].ytAlt = 'Alternative'
    p.playList(list)
  })
  await page.waitForFunction(() => active()?.id === 'video0')
  await page.evaluate(() => active().events.onError({ data: 101 }))
  await page.waitForFunction(() => active()?.id === 'Alternative' && p.playing.value)
  assert.deepEqual(await page.evaluate(() => [yt.knownVideo(list[0]), sync.famVideos.value['dz:0'], yt.ytQuota.value.s, previews]),
    ['Alternative', 'video0', 0, 0])
})

test('Après une erreur du lecteur, une seule relance et un diagnostic sans dépense de crédit', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => p.playList(list))
  await page.waitForFunction(() => active()?.id === 'video0')
  await page.evaluate(() => active().events.onError({ data: 153 }))
  await page.waitForFunction(() => events.length === 2 && active()?.id === 'video0')
  await page.evaluate(() => active().events.onError({ data: 153 }))
  await page.waitForFunction(() => p.mode.value === 'preview' && p.playing.value)
  assert.deepEqual(await page.evaluate(() => [events, yt.ytQuota.value.s, yt.ytFailure.value.includes('153')]),
    [['video0', 'video0'], 0, true])
})

test('Le bouton Actif exige la réponse du script dans la bonne iframe et disparaît à la déconnexion', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => (await import('/tests/ui-fixture.jsx')).mountExtension())
  const activeBtn = page.getByRole('button', { name: 'Actif · Passe-pubs mobile' })
  assert.equal(await activeBtn.count(), 0)
  await page.evaluate(() => p.playList(list))
  await activeBtn.waitFor()
  assert.equal(await page.evaluate(() => yt.ytExtVer.value), '1.17')
  await page.route('https://www.youtube.com/embed/empty', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }))
  await page.evaluate(() => new Promise(resolve => {
    const frame = active().frame
    frame.onload = () => resolve()
    frame.src = 'https://www.youtube.com/embed/empty'
  }))
  await activeBtn.click()
  await page.waitForFunction(() => !yt.ytChecking.value && !yt.ytExtVer.value)
  assert.equal(await activeBtn.count(), 0)
})

test('Une clé refusée conserve son diagnostic quand l’extrait échoue, sans sauter la file', async (t) => {
  const page = await setup(t)
  await page.route('https://www.googleapis.com/youtube/v3/**', (route) => route.fulfill({
    status: 403, json: { error: { errors: [{ reason: 'ipRefererBlocked' }] } }
  }))
  await page.evaluate(() => {
    list[0].yt = '-'
    list[0].preview = 'https://example.invalid/expire.mp3'
    store.settings.value = { ...store.settings.value, autoplay: true }
    p.playList(list)
  })
  await page.waitForFunction(() => !p.loading.value && yt.ytFailure.value.includes('Extrait Deezer indisponible'))
  assert.deepEqual(await page.evaluate(() => [yt.ytFailure.value.includes('Clé YouTube refusée'), yt.searchesOut(), yt.ytQuota.value.s, p.qi.value]), [true, false, 0, 0])
})

test('Un échec enregistré dans une vieille file ne remplace pas un lien du compte', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    store.upsertTrack({ ...list[0], yt: 'recupere123' })
    list[0].yt = '-'
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value && active()?.id === 'recupere123')
  assert.deepEqual(await page.evaluate(() => [yt.ytQuota.value.s, previews, store.tracks.value['dz:0'].yt]), [0, 0, 'recupere123'])
})

test('Le relais confirme le morceau puis bascule sans recommencer le chargement', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => p.playList(list.slice(0, 2)))
  await page.waitForFunction(() => p.nextReady.value)
  const before = await page.evaluate(() => [yt.lastWarmMs.value, events.slice(), active().id])
  assert.deepEqual(before.slice(1), [['video0', 'video1'], 'video0'])
  assert.ok(before[0] > 0 && before[0] < 2000)
  t.diagnostic('Préparation simulée en ' + before[0] + ' ms')
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value && active().id === 'video1')
  assert.deepEqual(await page.evaluate(() => [events, previews, active().muted]), [['video0', 'video1'], 0, false])
})

test('Un choix manuel garde la priorité sur la file, une pause annule la bascule', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    // Le relais lit une coupure qui progresse. Une horloge figée déclencherait
    // volontairement la récupération du lecteur bloqué sur une machine lente.
    const read = YT.Player.prototype.getVideoData
    YT.Player.prototype.getVideoData = function () { return this.id === 'video4' ? { video_id: 'coupure' } : read.call(this) }
    p.playList(list)
  })
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => p.playNow(list[4]))
  await page.waitForFunction(() => yt.warmState('video4') === 'loading')
  await page.waitForTimeout(800)
  assert.deepEqual(await page.evaluate(() => [yt.warmState('video4'), active().id]), ['loading', 'video0'])
  await page.evaluate(() => p.pause())
  await page.waitForTimeout(200)
  assert.deepEqual(await page.evaluate(() => [yt.warmState('video4'), p.playing.value, p.qi.value]), [null, false, 0])
})

test('Deux pubs de suite, la vitesse revient à la normale après chaque coupure', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => p.playList([list[0]]))
  await page.waitForFunction(() => !!yt.ytExtVer.value && p.playing.value)
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  for (let i = 0; i < 2; i++) {
    await frame.evaluate(() => v.parentElement.classList.add('ad-interrupting'))
    await page.waitForFunction(() => yt.ytAd.value && active().muted)
    await frame.evaluate(() => v.parentElement.classList.remove('ad-interrupting'))
    await page.waitForFunction(() => p.playing.value && !yt.ytAd.value)
    assert.equal(await frame.evaluate(() => v.playbackRate), 1)
  }
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
})

async function nativeFixture(page, fail = false, delayed = false) {
  const data = await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch(preview)).arrayBuffer())))
  const expires = Math.floor(Date.now() / 1000) + 3600
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({
    contentType: 'text/html', body: embed.replace('const v =', `
      const supports = HTMLMediaElement.prototype.canPlayType
      HTMLMediaElement.prototype.canPlayType = function(type) { return type === 'audio/mp4' ? 'probably' : supports.call(this, type) }
      window.${delayed ? 'pendingAudio' : 'ytInitialPlayerResponse'} = {
        videoDetails: { videoId: 'Exemple0001' }, playabilityStatus: { status: 'OK' },
        streamingData: { adaptiveFormats: [
          { mimeType: 'audio/mp4', signatureCipher: 'indisponible' },
          { mimeType: 'audio/mp4', url: 'https://test.googlevideo.com/videoplayback?expire=${expires}' }
        ] }
      }
      const v =`)
  }))
  const requests = []
  await page.route('https://test.googlevideo.com/**', (route) => {
    requests.push(route.request().url())
    if (fail) return route.fulfill({ status: 403, body: 'Interdit', contentType: 'text/plain' })
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1
    const headers = { 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${data.length}`
    return route.fulfill({ status: range ? 206 : 200, headers, contentType: 'audio/wav', body: Buffer.from(data.slice(start, end + 1)) })
  })
  await page.evaluate(() => {
    // Ces environnements Linux ne fournissent pas toujours le codec AAC.
    const supports = HTMLMediaElement.prototype.canPlayType
    HTMLMediaElement.prototype.canPlayType = function(type) { return type === 'audio/mp4' ? 'probably' : supports.call(this, type) }
    list = [{ ...list[0], yt: 'Exemple0001' }]
  })
  return requests
}

test('Une piste publique directe est lue en audio sans inscrire son adresse dans la bibliothèque', async (t) => {
  const page = await setup(t)
  await nativeFixture(page)
  await page.click('button')
  await page.waitForFunction(() => p.mode.value === 'native' && p.playing.value && __boum.audio.currentTime > 0)
  assert.deepEqual(await page.evaluate(() => [yt.ytVisible.value, previews, p.hasDirectAudio(p.current.value),
    JSON.stringify([store.tracks.value, p.queue.value, boumDiag()]).includes('googlevideo.com')]), [false, 0, true, false])
})

test('Une piste directe refusée reprend la même vidéo sans refaire de recherche', async (t) => {
  const page = await setup(t)
  const requests = await nativeFixture(page, true)
  await page.click('button')
  // WebKit peut signaler une requête échouée sans émettre « response ».
  await page.waitForFunction(() => p.mode.value === 'yt' && p.playing.value && yt.ytContent.value &&
    boumDiag().some(line => line.includes('flux audio indisponible, reprise du lecteur')))
  assert.ok(requests.length > 0)
  assert.deepEqual(await page.evaluate(() => [events, p.hasDirectAudio(p.current.value), yt.ytQuota.value.s]), [['Exemple0001'], false, 0])
})

test('Un lien expiré ou externe ne peut pas devenir une source audio', async (t) => {
  const page = await setup(t)
  const values = await page.evaluate(async () => {
    const { acceptAudio } = await import('/src/lib/mobile-audio.js')
    return ['https://test.googlevideo.com/videoplayback?expire=1', 'https://example.org/videoplayback?expire=9999999999',
      'https://example.org@bad.googlevideo.com/videoplayback?expire=9999999999'].map(u => acceptAudio('id', u, 'audio/mp4'))
  })
  assert.deepEqual(values, [false, false, false])
})

test('Le geste Safari active le son dans le bouton Boum sans ouvrir le clip', async (t) => {
  const page = await setup(t)
  await page.addStyleTag({ path: 'src/styles/player.css' })
  await page.evaluate(() => {
    yt.ytVolume(1)
    window.allowSound = false
    YT.Player.prototype.isMuted = function () { return this.muted }
    YT.Player.prototype.unMute = function () { if (allowSound) this.muted = false }
    p.playList([list[0]])
  })
  await page.waitForSelector('#yt-host.unlock')
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => { v.play = async () => {} })
  assert.equal(await page.locator('#yt-host.tap, #yt-host.docked').count(), 0)
  await page.evaluate(() => { window.allowSound = true })
  await frame.getByText('Activer le son').click()
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value && !yt.ytNeedsTap.value)
  assert.equal(await page.locator('#yt-host.ghost').count(), 1)
})

test('Économie de données et téléphone masqué, aucun relais vidéo automatique', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true } })
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value)
  await page.waitForTimeout(380)
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
  await page.evaluate(() => {
    navigator.connection.saveData = false
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    p.addToQueue([list[0]])
  })
  await page.waitForTimeout(380)
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => p.nextReady.value)
  assert.deepEqual(await page.evaluate(() => events), ['video0', 'video1'])
})

test('Le délai affiché inclut la préparation du titre que tu viens de choisir', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => p.playList(list))
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => {
    window.choiceAt = performance.now()
    p.playNow(list[4])
  })
  await page.waitForFunction(() => p.playing.value && p.current.value.id === 'dz:4')
  assert.deepEqual(await page.evaluate(() => p.upNext.value.map(t => t.id)),
    ['dz:1', 'dz:2', 'dz:3', 'dz:5', 'dz:6', 'dz:7', 'dz:8'])
  const [total, preparation, elapsed] = await page.evaluate(() => [p.lastStart.value.full, yt.lastWarmMs.value, performance.now() - choiceAt])
  assert.ok(total >= preparation && total <= elapsed + 10, [total, preparation, elapsed].join(' / '))
})

test('Un titre préparé en audio démarre en arrière-plan sans charger la vidéo à nouveau', async (t) => {
  const page = await setup(t)
  await nativeFixture(page)
  await page.evaluate(() => {
    list.unshift({ ...list[0], id: 'dz:10', yt: 'Exemple0002' })
    p.playList(list)
  })
  await page.waitForFunction(() => p.nextReady.value && p.hasDirectAudio(list[1]))
  const before = await page.evaluate(() => events.slice())
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    p.next()
  })
  await page.waitForFunction(() => p.mode.value === 'native' && p.playing.value && __boum.audio.currentTime > 0)
  assert.deepEqual(await page.evaluate(() => [p.qi.value, events, previews, yt.ytVisible.value]), [1, before, 0, false])
})

test('Sur ordinateur, le fondu ne coupe pas le lecteur réutilisé pour le suivant', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(() => p.playList(list.slice(0, 3)))
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.qi.value === 1 && p.playing.value && p.nextReady.value)
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.qi.value === 2 && p.playing.value && yt.ytContent.value)
  await page.waitForTimeout(500)
  // Quatre lecteurs, cinq à partir de 8 Go de mémoire, plus deux de secours.
  const players = await page.evaluate(() => navigator.deviceMemory < 8 ? 4 : 7)
  assert.deepEqual(await page.evaluate(() => [active().id, active().st, __boumYt.slots.length, events]), ['video2', 1, players, ['video0', 'video1', 'video2']])
})

test('Survol dans la file, une seconde synchronise anneau et pastille sans remplacer le suivant', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(async () => {
    const { mountQueue } = await import('/tests/hover-fixture.jsx')
    const get = YT.Player.prototype.getVideoData
    window.pub = true
    YT.Player.prototype.getVideoData = function () {
      return pub && (pub === 'history' ? this.id === 'video8' : ['video1', 'video3'].includes(this.id)) ? { video_id: 'coupure' } : get.call(this)
    }
    p.playList(list.slice(0, 7))
    p.heardNow.value = [{ t: list[8], ts: Date.now() }]
    mountQueue()
  })
  const first = page.locator('.queue-main .qrow').first()
  await first.locator('.prep-pill.wait').waitFor()
  await page.evaluate(() => { window.pub = false })
  await first.locator('.prep-pill.ok').waitFor()
  await page.evaluate(() => { window.pub = true })
  const third = page.locator('.queue-main .qrow').nth(2)
  await third.hover()
  // Vidéo connue : préparée dès 0,25 s dans la file, l'anneau n'apparaît qu'au bout d'une seconde.
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.prep-cursor.on').count(), 0)
  assert.equal(await third.locator('.prep-pill').count(), 0) // la pub passe déjà, l'affichage attend l'anneau
  assert.deepEqual(await page.evaluate(() => events), ['video0', 'video1', 'video3'])
  await third.locator('.prep-pill.wait').waitFor()
  await page.locator('.prep-cursor.on:not(.ok)').waitFor()
  assert.deepEqual(await page.evaluate(() => yt.warmSig.value.map(x => [x.id, x.role, x.state])),
    [['video1', 'next', 'ready'], ['video3', 'hover', 'loading']])
  await page.mouse.move(900, 600)
  await page.waitForFunction(() => !document.querySelector('.prep-cursor.on'))
  assert.equal(await third.locator('.prep-pill.wait').textContent(), 'Pub en cours')
  await page.evaluate(() => { window.pub = false })
  await third.locator('.prep-pill.ok').waitFor()
  await page.locator('.queue-main .qrow').nth(3).hover()
  await page.waitForFunction(() => yt.warmState('video4') === 'ready')
  assert.deepEqual(await page.evaluate(() => [yt.warmState('video1'), yt.warmState('video3'), events]), ['ready', 'ready', ['video0', 'video1', 'video3', 'video4']])
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && active().id === 'video1')
  assert.equal(await page.evaluate(() => events.filter(x => x === 'video1').length), 1)
  // La coupure suivante concerne le titre de l’historique uniquement.
  await page.evaluate(() => { window.pub = 'history' })
  const prev = page.locator('.qprev[data-prep-id="dz:8"]')
  await prev.hover()
  await prev.locator('.prep-pill.wait').waitFor()
  await page.mouse.move(900, 600)
  await page.evaluate(() => { window.pub = false })
  await prev.locator('.prep-pill.ok').waitFor()
})

test('Survol dans un album, une seule recherche pour un titre inconnu et aucune au passage rapide', async (t) => {
  const page = await setup(t, true)
  const queries = []
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url())
    const search = url.pathname.endsWith('/search')
    if (search) queries.push(url.searchParams.get('q'))
    return route.fulfill({ json: { items: [{
      id: search ? { videoId: 'Chanson1234' } : 'Chanson1234',
      snippet: { title: 'Titre 3', channelTitle: 'Boum - Topic' },
      status: { embeddable: true }, contentDetails: { duration: 'PT3M20S' }
    }] } })
  })
  await page.evaluate(async () => {
    const { mountAlbum } = await import('/tests/hover-fixture.jsx')
    store.addToLibrary(list.map((t, i) => ({ ...t, yt: undefined, album: 'Album', trackNo: i + 1 })))
    mountAlbum()
  })
  // Mesurer avant le survol pour que l’attente de stabilité de Playwright
  // ne prolonge pas le passage rapide au-delà d’une seconde.
  const dest = await page.locator('.trow').nth(3).boundingBox()
  await page.locator('.trow').nth(1).hover()
  await page.waitForTimeout(330)
  await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2)
  await page.waitForFunction(() => yt.warmState('Chanson1234') === 'ready')
  await page.locator('.trow').nth(3).click()
  await page.waitForFunction(() => p.playing.value && p.current.value.id === 'dz:3')
  assert.deepEqual(queries, ['Boum Titre 3'])
  assert.deepEqual(await page.evaluate(() => [events, yt.ytQuota.value.s]), [['Chanson1234'], 1])
})

test('Swipe sur ordinateur : l’artiste à gauche, la suite à droite, sans rien chevaucher', async t => {
  const page = await setup(t, true)
  await page.route('https://api.deezer.com/**', route => {
    const url = new URL(route.request().url()), n = [...Array(8).keys()]
    const song = i => ({ id: 900 + i, title: 'Extrait ' + i, duration: 200, preview: origin + '/x.wav', artist: { id: 50 + i, name: 'Artiste ' + i }, album: { id: 70 + i, title: 'Album ' + i } })
    const top = ['Tube A', 'Tube A (Remastered)', 'Tube B', 'Tube C'].map((title, k) => ({ ...song(20 + k), title }))
    const body = /\/chart/.test(url.pathname) ? { tracks: { data: n.map(song) }, albums: { data: [] }, artists: { data: [] }, playlists: { data: [] } }
      : /artist\/\d+\/top/.test(url.pathname) ? { data: top }
      : /artist\/\d+$/.test(url.pathname) ? { id: 50, name: 'Artiste', nb_fan: 1234 }
      : { data: /tracks$/.test(url.pathname) ? n.map(song) : [{ id: 1, title: 'Radio', name: 'Genre' }] }
    return route.fulfill({ contentType: 'text/javascript', body: url.searchParams.get('callback') + '(' + JSON.stringify(body) + ')' })
  })
  await page.route(origin + '/x.wav', route => route.abort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(async () => {
    for (const f of ['base', 'layout', 'views']) await import('/src/styles/' + f + '.css')
    const { mountApp } = await import('/tests/ui-fixture.jsx')
    await mountApp('swipe')
    document.querySelector('.app').parentElement.id = 'app'
    document.querySelectorAll('body > button').forEach(b => b.remove())
  })
  await page.locator('.sw-side.left button.sw-item').first().waitFor()
  assert.deepEqual(await page.locator('.sw-side.left .sw-item b').allTextContents(), ['Tube A', 'Tube B', 'Tube C'])
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 700], [1300, 720]]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(150)
    const box = async s => { const l = page.locator(s); return await l.isVisible() ? l.boundingBox() : null }
    const left = await box('.sw-side.left'), stage = await box('.sw-card.on .sw-stage'), nav = await box('.sw-dock'), right = await box('.sw-side.right')
    if (!left) continue
    assert.ok(left.x + left.width <= stage.x && stage.x + stage.width <= nav.x && nav.x + nav.width <= right.x && right.x + right.width <= width, width + ' ' + JSON.stringify([left, stage, nav, right]))
    assert.ok(left.width >= 170 && right.width >= 140, width + ' trop étroit ' + left.width + ' ' + right.width)
  }
  // Les boutons ne sont plus sur la pochette, et J'aime vise bien le titre affiché.
  assert.equal(await page.locator('.sw-card.on .sw-rail').isVisible(), false)
  await page.locator('.sw-dock .sw-btn', { hasText: 'J’aime' }).click()
  assert.equal(await page.evaluate(() => { const id = Object.keys(store.likes.value); return id.length === 1 && store.tracks.value[id[0]].title === document.querySelector('.sw-card.on .sw-title').textContent }), true)
  assert.equal(await page.locator('.sw-dock .sw-btn.on').count(), 1)
  const aim = await page.locator('.sw-side.right .sw-item b').nth(2).textContent()
  await page.locator('.sw-side.right .sw-item').nth(2).click()
  await page.waitForFunction(x => document.querySelector('.sw-card.on .sw-title').textContent.startsWith(x), aim)
  const now = await page.locator('.sw-card.on .sw-title').textContent()
  const side = await page.locator('.sw-side.left').boundingBox()
  await page.mouse.move(side.x + 20, side.y + 20)
  await page.mouse.wheel(0, 120)
  await page.waitForFunction(x => document.querySelector('.sw-card.on .sw-title').textContent !== x, now)
})

test('Recherche : « TopBoy » et « Artiste ft. X - Titre » sont reconnus, un faux titre reste refusé', async (t) => {
  const page = await setup(t)
  const names = { 'S-Pion Top Boy': 'S-Pion - TopBoy (Clip officiel) ft. F430', 'Shakira Loca': 'Shakira ft. Dizzee Rascal - Loca (Official Video)', 'Boum Autre chose': 'Boum - Rien à voir' }
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url()), q = url.searchParams.get('q')
    const key = q ? Object.keys(names).findIndex(k => q === k || q === k.replace(/^(\S+) (.*)$/, '$2 - $1 audio')) : +url.searchParams.get('id').slice(-1)
    return route.fulfill({ json: { items: key < 0 ? [] : [{ id: q ? { videoId: 'Chanson123' + key } : 'Chanson123' + key, snippet: { title: Object.values(names)[key], channelTitle: 'Chaîne' }, status: { embeddable: true }, contentDetails: { duration: 'PT3M20S' } }] } })
  })
  const found = await page.evaluate(async () => {
    const one = (id, artist, title) => yt.findVideo({ id: 'dz:9' + id, src: 'deezer', artist, title, duration: 200 })
    return [await one(1, 'S-Pion', 'Top Boy'), await one(2, 'Shakira', 'Loca'), await one(3, 'Boum', 'Autre chose')]
  })
  assert.deepEqual(found, ['Chanson1230', 'Chanson1231', null])
})

test('« Corsaire » de Le Crime : la « Lyrics Video » officielle est jouée, jamais le titre d’un autre ni une version de fan', async (t) => {
  const page = await setup(t)
  const videos = {
    KevniCorsai: ['Kevni - Corsaire (Clip Officiel)', 'Kevni', 206], CrimeCorsai: ['Le Crime - Corsaire (Lyrics Video)', 'Le Crime', 128],
    FanSpedUp12: ['Le Crime - Signal (sped up)', 'edits fr', 124], ParoleFan12: ['Le Crime - Signal (Paroles / Lyrics Video)', 'Paroles FR', 125],
    ParoleLong1: ['Le Crime - Vertige (Lyrics Video)', 'Paroles FR', 190], ParoleTub12: ['Le Crime - Red Flag (Lyrics Video)', 'Paroles FR', 141], RedFlagClip: ['Le Crime & Gims - Red Flag (Clip Officiel)', 'Le Crime', 141]
  }
  const pick = { Corsaire: ['KevniCorsai', 'CrimeCorsai'], Signal: ['FanSpedUp12', 'ParoleFan12'], Vertige: ['ParoleLong1'], 'Red Flag': ['ParoleTub12', 'RedFlagClip'] }
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url()), q = url.searchParams.get('q')
    const ids = q ? pick[Object.keys(pick).find((k) => q.includes(k))] || [] : (url.searchParams.get('id') || '').split(',').filter((id) => videos[id])
    return route.fulfill({ json: { items: ids.map((id) => ({ id: q ? { videoId: id } : id, snippet: { title: videos[id][0], channelTitle: videos[id][1] }, status: { embeddable: true }, contentDetails: { duration: 'PT' + videos[id][2] + 'S' } })) } })
  })
  const found = await page.evaluate(async () => {
    const one = (id, title, duration) => yt.findVideo({ id: 'dz:77' + id, src: 'deezer', artist: 'Le Crime', title, duration })
    return [await one(1, 'Corsaire', 127), await one(2, 'Signal', 124), await one(3, 'Vertige', 144), await one(4, 'Red Flag', 140)]
  })
  assert.deepEqual(found, ['CrimeCorsai', 'ParoleFan12', null, 'RedFlagClip'])
})

test('Page Recherche : une phrase est comprise, un mot introuvable est laissé de côté, l’artiste mal écrit arrive en premier', async (t) => {
  const page = await setup(t, true)
  const asked = [], song = (id, title, artist, rank) => ({ id, title, title_short: title, duration: 200, rank, artist: { id: artist.length, name: artist }, album: { id: 1, title: 'Album' }, preview: '' })
  const songs = { 'gims le crime': [song(1, 'Red Flag', 'Le Crime', 980000)], 'ninho jefe': [song(2, 'Jefe', 'Ninho', 800000)], 'aya nakamoura': [song(3, 'Autre', 'Inconnu', 1000)] }
  await page.route('https://api.deezer.com/**', route => {
    const url = new URL(route.request().url()), q = url.searchParams.get('q')
    if (url.pathname === '/search/track') asked.push(q)
    const data = url.pathname === '/search/track' ? songs[q] || [] : url.pathname === '/search/artist' && q === 'aya nakamoura' ? [{ id: 9, name: 'Aya Nakamura', nb_fan: 2800000 }]
      : url.pathname === '/artist/9/top' ? [song(4, 'Djadja', 'Aya Nakamura', 990000)] : []
    const cb = url.searchParams.get('callback'), json = JSON.stringify({ data })
    return route.fulfill(cb ? { contentType: 'text/javascript', body: cb + '(' + json + ')' } : { contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: json })
  })
  await page.evaluate(async () => (await import('/tests/ui-fixture.jsx')).mountApp('search?q=' + encodeURIComponent('la chanson de gims avec le crime')))
  await page.locator('.top-result', { hasText: 'Red Flag' }).waitFor()
  assert.deepEqual(asked, ['la chanson de gims avec le crime', 'gims le crime'])
  const note = page.locator('.search-note')
  assert.match(await note.textContent(), /gims le crime/)
  const field = page.locator('.search-field input')
  await field.fill('ninho zzzz jefe')
  await page.locator('.top-result', { hasText: 'Jefe' }).waitFor()
  assert.match(await note.textContent(), /ninho jefe/)
  await field.fill('aya nakamoura')
  await page.locator('.top-result', { hasText: 'Aya Nakamura' }).waitFor()
  assert.equal(await note.count(), 0)
  assert.match(await page.locator('.tlist > *').first().textContent(), /Djadja/)
})

test('Recherche : la limite par minute ne bloque pas la journée, celle du jour si', async (t) => {
  const page = await setup(t)
  let message = "Quota exceeded for quota metric 'Queries' and limit 'Queries per minute' of service 'youtube.googleapis.com'"
  await page.route('https://www.googleapis.com/youtube/v3/**', route => route.fulfill({ status: 429, json: { error: { message, errors: [{ reason: 'rateLimitExceeded' }] } } }))
  const out = id => page.evaluate(async id => { await yt.findVideo({ id, src: 'deezer', artist: 'A', title: 'Titre', duration: 200 }).catch(() => {}); return yt.quotaOutNow() }, id)
  assert.equal(await out('dz:91'), false)
  message = "Quota exceeded for quota metric 'Search Queries' and limit 'Search Queries per day' of service 'youtube.googleapis.com'"
  assert.equal(await out('dz:92'), true)
})

test('Pause sur ordinateur : le suivant et le titre survolé continuent de se préparer', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(() => {
    const get = YT.Player.prototype.getVideoData
    window.pub = true
    YT.Player.prototype.getVideoData = function () { return pub && ['video1', 'video4'].includes(this.id) ? { video_id: 'coupure' } : get.call(this) }
    p.playList(list.slice(0, 3))
  })
  await page.waitForFunction(() => p.playing.value && yt.warmState('video1') === 'loading')
  await page.evaluate(() => p.hoverPrep(list[4]))
  await page.waitForFunction(() => yt.warmState('video4') === 'loading')
  await page.evaluate(() => p.pause())
  await page.waitForTimeout(500)
  await page.evaluate(() => p.toggle())
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(() => { window.pub = false })
  await page.waitForFunction(() => yt.warmState('video1') === 'ready' && yt.warmState('video4') === 'ready')
  assert.deepEqual(await page.evaluate(() => ['video1', 'video4'].map(id => events.filter(x => x === id).length)), [1, 1])
})

test('Recherche vide : la chaîne officielle de l’artiste donne le titre, jamais un autre morceau', async t => {
  const page = await setup(t)
  const calls = []
  const songs = { Jefe1234567: ['Ninho - Jefe (Clip officiel)', 179], Putana12345: ['Ninho - Putana (Clip officiel)', 230], Destin12345: ['Ninho - Le Destin Appelle (Clip Officiel)', 300], LiveLive123: ['Ninho - Zipette (Live)', 180] }
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url()), kind = url.pathname.split('/').pop(), q = url.searchParams
    calls.push(kind === 'search' ? q.get('q') : kind + (q.get('pageToken') || ''))
    if (kind === 'search') return route.fulfill({ json: { items: [] } })
    if (kind === 'playlistItems') {
      assert.equal(q.get('playlistId'), 'UUninho')
      const page2 = q.get('pageToken'), ids = page2 ? ['Putana12345', 'LiveLive123'] : ['Jefe1234567', 'Destin12345']
      return route.fulfill({ json: { nextPageToken: page2 ? undefined : 'P2', items: ids.map(id => ({ snippet: { title: songs[id][0], videoOwnerChannelTitle: 'Ninho', resourceId: { videoId: id } } })) } })
    }
    return route.fulfill({ json: { items: q.get('id').split(',').map(id => ({ id, snippet: { title: songs[id][0], channelTitle: 'Ninho', channelId: 'UCninho' }, status: { embeddable: true }, contentDetails: { duration: 'PT' + songs[id][1] + 'S' } })) } })
  })
  const found = await page.evaluate(async () => {
    store.addToLibrary([{ id: 'dz:80', src: 'deezer', artist: 'Ninho', title: 'Jefe', duration: 185, yt: 'Jefe1234567' }])
    const one = (id, title, duration) => yt.findVideo({ id: 'dz:' + id, src: 'deezer', artist: 'Ninho', title, duration })
    return [await one(81, 'Putana', 184), await one(82, 'Destin', 200), await one(83, 'Zipette', 180)]
  })
  assert.deepEqual(found, ['Putana12345', null, null])
  // Une seule recherche pour « Putana », et la chaîne n'est lue qu'une fois.
  assert.deepEqual(calls.slice(0, 5), ['Ninho Putana', 'videos', 'playlistItems', 'playlistItemsP2', 'videos'])
  assert.equal(calls.filter(x => /^playlistItems/.test(x)).length, 2)
})

test('Recherche YouTube vide, deux autres formulations avant de renoncer', async (t) => {
  const page = await setup(t)
  const queries = []
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url())
    const search = url.pathname.endsWith('/search')
    const q = url.searchParams.get('q')
    if (search) queries.push(q)
    return route.fulfill({ json: { items: search && (/^Boum /.test(q) && !/^Boum L’amour clip/.test(q) || /Introuvable/.test(q)) ? [] : [{
      id: search ? { videoId: 'Chanson1234' } : 'Chanson1234',
      snippet: { title: 'L’amour', channelTitle: 'Boum - Topic', liveBroadcastContent: 'none' },
      status: { embeddable: true }, contentDetails: { duration: 'PT3M20S' }
    }] } })
  })
  const found = await page.evaluate(async () => {
    const t = { src: 'deezer', artist: 'Boum', duration: 200 }
    return [await yt.findVideo({ ...t, id: 'dz:91', title: 'L’amour' }), await yt.findVideo({ ...t, id: 'dz:92', title: 'Introuvable' })]
  })
  assert.deepEqual(found, ['Chanson1234', null])
  assert.deepEqual(queries, ['Boum L’amour', 'Boum L’amour clip officiel', 'Boum Introuvable', 'Boum Introuvable clip officiel', 'Introuvable - Boum audio'])
})

test('Après une pub coupée, le morceau retenu par YouTube est gardé au lieu d’être rechargé', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    const data = YT.Player.prototype.getVideoData, time = YT.Player.prototype.getCurrentTime
    window.hold = true
    YT.Player.prototype.getVideoData = function () { return hold && this.id === 'video1' ? { video_id: 'pub' } : data.call(this) }
    YT.Player.prototype.getCurrentTime = function () { return hold && this.id === 'video1' ? 3 : time.call(this) }
    p.playList(list)
  })
  await page.waitForFunction(() => yt.warmState('video1') === 'loading')
  await page.waitForTimeout(600)
  const state = await page.evaluate(() => {
    const sl = __boumYt.slots.find(s => s.warm?.id === 'video1')
    sl.extAd = false
    sl.extEndAt = Date.now()
    sl.warm.hadAd = true
    sl.warm.lastMove = Date.now() - 9000
    const attente = yt.canPromote('video1')
    sl.extEndAt = Date.now() - 36000
    sl.warm.since = Date.now() - 40000
    const vieux = yt.canPromote('video1')
    sl.extEndAt = Date.now()
    return [attente, vieux]
  })
  assert.deepEqual(state, [true, false])
  await page.evaluate(() => p.next())
  await page.waitForTimeout(500)
  await page.evaluate(() => { hold = false })
  await page.waitForFunction(() => p.playing.value && p.qi.value === 1 && yt.ytContent.value)
  assert.equal(await page.evaluate(() => events.filter(x => x === 'video1').length), 1)
})

test('Écouter écran verrouillé, fichiers et musique libre sans jamais de titre YouTube', async (t) => {
  const page = await setup(t)
  const got = await page.evaluate(async () => {
    const lock = await import('/src/lib/lockscreen.js')
    const free = (i) => ({ id: 'au:libre' + i, src: 'audius', artist: 'Libre ' + i, title: 'Son ' + i, duration: 200 })
    store.addToLibrary([list[0], list[1], free(1)])
    lock.freeTracks.value = { Pop: [free(2), free(3)], Electronic: [free(4)] }
    const mine = lock.lockedTracks().map(x => x.id)
    const ok = lock.playLocked()
    const file = p.queue.value.map(x => x.id), seul = p.audioOnly.value
    lock.playLocked('Pop')
    return { mine, ok, file, seul, pop: p.queue.value.map(x => x.id).sort(), videos: events.length }
  })
  // Rien n'est ajouté aux titres de la personne ; un style choisi ne donne que ce style.
  assert.deepEqual(got, { mine: ['au:libre1'], ok: true, file: ['au:libre1'], seul: true, pop: ['au:libre2', 'au:libre3'], videos: 0 })
})

test('Mix du jour compact sur l’accueil, liste complète au clic sur son nom', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountMix } = await import('/tests/hover-fixture.jsx')
    const { dailyMix } = await import('/src/lib/mix.js')
    store.addToLibrary(list[0])
    dailyMix.value = { day: new Date().toLocaleDateString('sv'), tracks: list }
    mountMix()
  })
  const tile = page.locator('.mix-quick')
  await tile.waitFor()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok((await tile.boundingBox()).height <= 60)
    assert.equal(await page.getByText('Titre 3', { exact: true }).count(), 0)
  }
  await tile.locator('a').click()
  await page.waitForSelector('.trow')
  assert.equal(await page.locator('.trow').count(), 9)
  assert.deepEqual(await page.evaluate(() => events), [])
})

test('Balayage, nouvelle pochette immédiate et ancien son maintenu pendant une coupure de plus de cinq secondes', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountPlayer } = await import('/tests/hover-fixture.jsx')
    list.forEach((v, i) => { v.artwork = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><title>' + i + '</title></svg>') })
    const get = YT.Player.prototype.getVideoData
    window.pub = true
    YT.Player.prototype.getVideoData = function () {
      return pub && this.id !== 'video0' ? { video_id: 'coupure' } : get.call(this)
    }
    p.playList(list)
    mountPlayer()
    window.swipeLeft = (selector) => {
      for (const [type, x] of [['touchstart', 210], ['touchend', 70]]) {
        const e = new Event(type, { bubbles: true, cancelable: true })
        const touches = [{ clientX: x, clientY: 72 }]
        Object.assign(e, { touches: type === 'touchstart' ? touches : [], changedTouches: touches })
        document.querySelector(selector).dispatchEvent(e)
      }
    }
  })
  await page.waitForFunction(() => p.playing.value && yt.warmState('video1') === 'loading')
  await page.evaluate(() => swipeLeft('.mini'))
  await page.waitForFunction(() => document.querySelector('.mini-title').textContent === 'Titre 1')
  await page.evaluate(() => { p.nowOpen.value = true })
  await page.waitForSelector('.np.open .np-art img')
  await page.evaluate(() => swipeLeft('.np-art'))
  await page.waitForFunction(() => document.querySelector('.np-title').textContent === 'Titre 2')
  assert.deepEqual(await page.evaluate(() => ['.mini', '.np-art', '.tb-lcd'].map(s =>
    document.querySelector(s + ' img').getAttribute('src') === list[2].artwork)), [true, true, true])
  await page.waitForTimeout(5400)
  assert.match(await page.locator('.toasts').textContent(), /Titre 2.*fin de la pub/)
  assert.deepEqual(await page.evaluate(() => [p.qi.value, p.playing.value, p.displayedTrack.value.id, active().id, active().st, active().muted, previews]),
    [0, true, 'dz:2', 'video0', 1, false, 0])
  await page.evaluate(() => { window.pub = false })
  await page.waitForFunction(() => p.qi.value === 2 && p.playing.value && yt.ytContent.value)
  await page.waitForFunction(() => !document.querySelector('.toasts').textContent)
  assert.deepEqual(await page.evaluate(() => [p.pendingTrack.value, active().id, events.filter(id => id === 'video2').length, previews]),
    [null, 'video2', 1, 0])
})

test('Une vidéo déjà chargée par le lecteur démarre sans relancer sa préparation', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    const Player = YT.Player
    YT.Player = class extends Player {
      constructor(node, options) {
        super(node, options)
        this.id = options.videoId
        this.t = 0
        this.st = 5
      }
    }
    p.playList(list.slice(0, 2))
  })
  await page.waitForFunction(() => p.playing.value && p.nextReady.value)
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && active().id === 'video1')
  assert.deepEqual(await page.evaluate(() => [events, previews, active().muted]), [[], 0, false])
})

test('Retour au titre précédent, la vidéo en pause est réutilisée sans nouveau chargement', async t => {
  const page = await setup(t)
  await page.evaluate(() => p.playList(list.slice(0, 2)))
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && active().id === 'video1')
  await page.evaluate(() => p.playNow(list[0]))
  await page.waitForFunction(() => p.playing.value && active().id === 'video0' && yt.ytContent.value)
  assert.deepEqual(await page.evaluate(() => [events, active().muted, previews]), [['video0', 'video1'], false, 0])
  t.diagnostic('Retour simulé en ' + Math.round(await page.evaluate(() => p.lastStart.value.full)) + ' ms')
})

test('Un clic suspend la préparation concurrente puis la reprend sans recharger', async t => {
  const page = await setup(t, true)
  await page.evaluate(() => {
    const read = YT.Player.prototype.getVideoData
    window.blocked = new Set(['video1', 'video4'])
    YT.Player.prototype.getVideoData = function () {
      return blocked.has(this.id) ? { video_id: 'coupure' } : read.call(this)
    }
    window.stateOf = id => __boumYt.slots.find(s => s.player?.id === id)?.player.st
    p.playList(list)
  })
  await page.waitForFunction(() => stateOf('video1') === 1)
  await page.evaluate(() => p.playNow(list[4]))
  await page.waitForFunction(() => stateOf('video4') === 1)
  assert.deepEqual(await page.evaluate(() => [active().id, stateOf('video1'), active().muted]), ['video0', 2, false])
  await page.evaluate(() => blocked.delete('video4'))
  await page.waitForFunction(() => active().id === 'video4' && p.playing.value && stateOf('video1') === 1)
  await page.evaluate(() => blocked.delete('video1'))
  await page.waitForFunction(() => p.nextReady.value)
  assert.deepEqual(await page.evaluate(() => events), ['video0', 'video1', 'video4'])
})

test('Réouverture avec un titre connu, le script seul démarre avant le clic sans crédit', async t => {
  const page = await setup(t)
  let scripts = 0
  await page.route('https://www.youtube.com/iframe_api', route => {
    scripts++
    return route.fulfill({ contentType: 'application/javascript', body: 'window.YT = window.savedYT; window.onYouTubeIframeAPIReady()' })
  })
  await page.evaluate(async () => {
    const { db } = await import('/src/lib/db.js')
    window.savedYT = window.YT
    delete window.YT
    store.upsertTrack(list[0])
    await db.kvSet('player', { queue: [{ ...list[0], yt: undefined }], qi: 0 })
    await p.initPlayer()
  })
  await page.waitForFunction(() => window.YT?.Player != null)
  assert.deepEqual(await page.evaluate(() => [events, document.querySelectorAll('iframe').length]), [[], 0])
  await page.evaluate(() => p.play())
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  assert.equal(scripts, 1)
  assert.deepEqual(await page.evaluate(() => [events, yt.ytQuota.value.s || 0]), [['video0'], 0])
})

test('Safari bloqué en mémoire tampon, le même titre repart sans recherche', async t => {
  const page = await setup(t, false, true)
  await page.evaluate(() => {
    const play = YT.Player.prototype.playVideo
    YT.Player.prototype.playVideo = function () {
      if (events.length === 1) this.state(3)
      else play.call(this)
    }
    p.playList(list.slice(0, 1))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value, null, { timeout: 22000 })
  assert.deepEqual(await page.evaluate(() => [events, p.loading.value, yt.ytQuota.value.s, previews]),
    [['video0', 'video0'], false, 0, 0])
})

test('Un ancien script propose la mise à jour vers le fichier mobile versionné', async t => {
  const page = await setup(t)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({
    contentType: 'text/html', body: embed.replace("const VER = '1.17'", "const VER = '1.6'")
  }))
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountExtension()
    p.playList(list.slice(0, 1))
  })
  await page.getByRole('button', { name: 'Mettre à jour le passe-pubs mobile' }).waitFor()
  const link = page.getByRole('link', { name: 'Installer la version 1.17' })
  assert.match(await link.getAttribute('href'), /boum-1\.17\.user\.js$/)
  assert.equal(await page.evaluate(() => yt.ytExtVer.value), '1.6')
})

test('Barre tactile, agrandissement et aperçu des temps avant une seule avance', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountPlayer } = await import('/tests/hover-fixture.jsx')
    p.playList(list.slice(0, 1))
    p.nowOpen.value = true
    mountPlayer()
  })
  await page.waitForFunction(() => yt.ytContent.value && p.dur.value === 200)
  await page.evaluate(() => {
    window.seeks = []
    active().seekTo = time => { seeks.push(time); active().t = time }
  })
  const bar = page.locator('.np-scrub .scrub')
  await bar.waitFor()
  await page.waitForTimeout(600)
  const box = await bar.boundingBox()
  assert.ok(box.height >= 44)
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .751, y)
  await page.waitForFunction(() => document.querySelector('.np-scrub .scrub-track').offsetHeight >= 14)
  assert.match(await page.locator('.np-times > span').first().textContent(), /2:(29|30)/)
  assert.deepEqual(await page.evaluate(() => seeks), [])
  await page.mouse.up()
  await page.waitForFunction(() => !document.querySelector('.scrub.drag'))
  const jumps = await page.evaluate(() => seeks)
  assert.ok(jumps.length === 1 && Math.abs(jumps[0] - 150) < 1)
})

test('Économie d’énergie locale, aucun relais automatique et retour au préchargement', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountExtension()
    yt.setEnergySaver(true)
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value)
  await page.waitForTimeout(420)
  assert.deepEqual(await page.evaluate(() => [events, localStorage.getItem('boum-mobile-eco'), yt.warmSig.value]), [['video0'], '1', []])
  const eco = page.getByRole('checkbox', { name: 'Économie d’énergie' })
  assert.ok(await eco.isChecked())
  await eco.evaluate(el => el.click())
  await page.waitForFunction(() => p.nextReady.value)
  assert.deepEqual(await page.evaluate(() => [events, localStorage.getItem('boum-mobile-eco')]), [['video0', 'video1'], '0'])
})

test('Pub mobile, aucun faux bouton Ignorer ni rectangle vidéo', async t => {
  const page = await setup(t)
  await page.evaluate(async () => (await import('/tests/ui-fixture.jsx')).mountControls())
  await page.click('button')
  await page.waitForFunction(() => window.active()?.id)
  await page.evaluate(() => { active().getVideoData = () => ({ video_id: 'pub' }); window.__boumAd(true) })
  await page.waitForTimeout(5500)
  assert.equal(await page.evaluate(() => yt.ytAd.value), true)
  assert.equal(await page.locator('.sound-prompt, #yt-host.tap, #yt-host.docked').count(), 0)
  assert.equal(await page.locator('#yt-host.ghost').count(), 1)
})

test('Barre installée, zone système réservée une fois et dernier titre accessible', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await import('/tests/ui-fixture.jsx')
    document.body.innerHTML = '<div class="app installed has-player" style="--sb:34px;--st:47px"><div class="main"><div class="content"><div style="height:1800px"></div><div id="last">Fin</div></div></div><div class="mini"></div><nav class="tabbar"></nav></div>'
  })
  for (const [width, height] of [[390,844],[320,568],[844,390]]) {
    await page.setViewportSize({width,height})
    const result = await page.evaluate(() => {
      const el = s => document.querySelector(s)
      el('.content').scrollTop = 5000
      const box = s => el(s).getBoundingClientRect()
      return [box('.tabbar').height - 34, box('.mini').height, box('.tabbar').top - box('.mini').bottom, box('#last').bottom <= box('.mini').top]
    })
    assert.deepEqual(result, [width === 390 ? 49 : 44, 54, 4, true])
  }
})

test('Drive privé, échange dans les deux sens, retrait local et mauvais compte', async t => {
  const pc = await setup(t, true)
  const phone = await setup(t)
  const files = []
  let account
  for (const [page, i] of [[pc, 0], [phone, 1]]) {
    await page.exposeFunction('bindDrive', key => (account ||= key) === key)
    // WebKit ne fournit pas postDataBuffer() pour un Blob multipart.
    let uploadBody
    await page.exposeFunction('captureUpload', body => { uploadBody = body })
    await page.route('https://www.googleapis.com/**', async route => {
      const req = route.request()
      const url = new URL(req.url())
      const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization,content-type' }
      if (req.method() === 'OPTIONS') return route.fulfill({ headers })
      if (url.pathname.endsWith('/about')) return route.fulfill({ headers, json: { user: { permissionId: req.headers().authorization }, storageQuota: { limit: '500000000000', usage: '76000000000' } } })
      if (req.method() === 'POST') {
        const parts = uploadBody.split('--' + req.headers()['content-type'].split('boundary=')[1])
        const info = JSON.parse(parts[1].split('\r\n\r\n')[1])
        const bytes = parts[2].split('\r\n\r\n')[1].slice(0, -2)
        const f = { ...info, id: String(files.length), size: bytes.length, bytes }
        files.push(f)
        return route.fulfill({ headers, json: f })
      }
      if (url.searchParams.get('alt')) return route.fulfill({ headers, body: files[url.pathname.split('/').pop()].bytes })
      return route.fulfill({ headers, json: { files } })
    })
    await page.evaluate(async i => {
      const request = window.fetch
      window.fetch = async (url, opts) => {
        if (opts?.body instanceof Blob) await captureUpload(await opts.body.text())
        return request(url, opts)
      }
      window.drive = await import('/src/lib/drive.js')
      window.google = { accounts: { oauth2: { initTokenClient: opts => ({
        requestAccessToken: () => opts.callback({ scope: opts.scope, expires_in: 3600, access_token: window.token || 'demo' })
      }) } } }
      drive.watchDrive({ uid: 'demo', active: () => true, bind: key => bindDrive(key), listen: () => () => {}, notify: () => {} })
      store.addToLibrary(list.slice(0, 2))
      await store.saveBlob(list[i].id, new Blob(['audio' + i], { type: 'audio/mpeg' }))
      window.startDrive = () => drive.connectDrive('123-test.apps.googleusercontent.com')
      startDrive()
    }, i)
    await page.waitForFunction(() => drive.driveStatus.value.includes('sur Drive'))
    const status = await page.evaluate(() => drive.driveStatus.value)
    assert.ok(status.includes('sur Drive · ' + (i + 1) * 6 + ' o.'))
    assert.ok(status.includes('compte Google à la connexion · 424 Go'))
  }
  assert.equal(files.length, 2)
  await pc.evaluate(() => drive.syncDrive())
  for (const page of [pc, phone]) {
    assert.deepEqual(await page.evaluate(() => Promise.all(list.slice(0, 2).map(async t => (await store.getBlob(t.id)).text()))), ['audio0', 'audio1'])
  }
  await phone.evaluate(async () => { await store.deleteBlob(list[0].id); await drive.syncDrive() })
  assert.equal(await phone.evaluate(() => store.offline.value.size), 1)
  await phone.evaluate(() => drive.syncDrive(true))
  assert.equal(await phone.evaluate(() => store.offline.value.size), 2)
  await phone.evaluate(() => { drive.disconnectDrive(); window.token = 'other'; startDrive() })
  await phone.waitForFunction(() => drive.driveStatus.value.includes('autre Drive'))
  assert.equal(files.length, 2)
})

test('Lecteur éco noir et jaune, file à la demande et retour sans interrompre le son', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { mountPlayer } = await import('/tests/ui-fixture.jsx')
    store.settings.value = { ...store.settings.value, ytVideo: true }
    p.playList(list)
    p.nowOpen.value = true
    mountPlayer()
  })
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => yt.setEnergySaver(true))
  await page.waitForSelector('.eco-player')
  assert.equal(await page.locator('.np-bg,.yt-slot,.np-panel,.np-blob').count(), 0)
  assert.equal(await page.locator('#yt-host iframe').count(), 1)
  assert.equal(await page.evaluate(() => yt.ytShowVideo()), false)
  for (const [width,height] of [[390,844],[320,568],[844,390]]) {
    await page.setViewportSize({width,height})
    const pause = await page.locator('.eco-play').boundingBox()
    assert.ok(pause.y > 0 && pause.y + pause.height < height)
    await page.locator('.eco-queue').click()
    await page.waitForSelector('.np-panel .qrow')
    assert.ok(await page.locator('.np-panel').evaluate(el => el.clientHeight > 60))
    await page.locator('.eco-queue').click()
  }
  await page.locator('.eco-head .icon-btn').first().click()
  assert.equal(await page.locator('.np').count(), 0)
  await page.evaluate(() => { p.nowOpen.value = true })
  await page.locator('.eco-exit').click()
  await page.waitForSelector('.np.open .yt-slot')
  assert.deepEqual(await page.evaluate(() => [p.playing.value,active().id,store.settings.value.ytVideo]), [true,'video0',true])
})

test('Mode éco, la vidéo de secours est libérée après le démarrage audio', async t => {
  const page = await setup(t)
  await nativeFixture(page)
  await page.evaluate(() => yt.setEnergySaver(true))
  await page.click('button')
  await page.waitForFunction(() => p.mode.value === 'native' && p.playing.value && __boum.audio.currentTime > 0)
  assert.equal(await page.locator('#yt-host iframe').count(), 0)
})

test('Drive, refus Google, fenêtre bloquée et absence de réponse permettent de réessayer', async t => {
  const page = await setup(t)
  const statuses = await page.evaluate(async () => {
    const d = await import('/src/lib/drive.js')
    const stop = d.watchDrive({uid:'test', active:()=>true, listen:()=>()=>{}})
    let client, timeout
    const original = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 120000) { timeout = fn; return }
      return original(fn, ms, ...args)
    }
    window.google = { accounts: { oauth2: { initTokenClient(opts) {
      client = opts
      return { requestAccessToken() {} }
    } } } }
    const start = () => d.connectDrive('123-test.apps.googleusercontent.com')
    const statuses = []
    for (const fail of [() => client.callback({error:'access_denied'}), () => client.error_callback({type:'popup_failed_to_open'}), () => timeout()]) {
      start()
      fail()
      statuses.push([d.driveBusy.value, d.driveStatus.value])
    }
    window.setTimeout = original
    stop()
    return statuses
  })
  assert.ok(statuses.every(([busy]) => !busy))
  assert.match(statuses[0][1], /access_denied/)
  assert.match(statuses[1][1], /Fenêtre bloquée/)
  assert.match(statuses[2][1], /Aucune réponse/)
})

test('Stockage, 70 Mo de données du site et zéro audio après suppression', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    Object.defineProperty(navigator, 'storage', { value: { estimate: async () => ({usage: 70e6, quota: 11e9}) } })
    store.addToLibrary(list.slice(0, 1))
    await store.saveBlob(list[0].id, new Blob([new Uint8Array(1200000)], {type:'audio/mpeg'}))
    await (await import('/tests/ui-fixture.jsx')).mountDownloads()
  })
  await page.getByText('Audio hors connexion · 1,2 Mo').waitFor()
  await page.evaluate(() => store.deleteBlob(list[0].id))
  await page.getByText('Audio hors connexion · 0 o').waitFor()
  await page.locator('.offline-storage summary').click()
  assert.match(await page.locator('.offline-storage details').innerText(), /70 Mo au total/)
})

test('Mixage, réponse du grave et des voix, plafond et stéréo sur un signal fort', async t => {
  const page = await setup(t)
  const results = await page.evaluate(async () => {
    const { makeMix, chooseMix } = await import('/src/lib/equalizer.js')
    chooseMix('techno', true, 8)
    const results = {}
    for (const key of ['original','balanced','techno','vocal']) {
      const rate = 48000
      const ctx = new OfflineAudioContext(2, rate, rate)
      const source = ctx.createBufferSource()
      const buf = ctx.createBuffer(2, rate, rate)
      const l = buf.getChannelData(0), r = buf.getChannelData(1)
      for (let i = 0; i < rate; i++) {
        const hz = [50, 300, 2350, 60][Math.floor(i / 12000)]
        l[i] = (i >= 36000 ? 1 : 0.1) * Math.sin(2 * Math.PI * hz * i / rate)
        r[i] = -l[i] / 2
      }
      source.buffer = buf
      await makeMix(ctx, source, key, key === 'techno')
      source.start()
      const out = await ctx.startRendering()
      const left = out.getChannelData(0), right = out.getChannelData(1)
      const peak = (a, b) => left.slice(a,b).reduce((p,x) => Math.max(p, Math.abs(x)), 0)
      results[key] = [peak(5000,11000), peak(17000,23000), peak(29000,35000), peak(36000,rate),
        left.reduce((err,x,i) => Math.max(err, Math.abs(x / 2 + right[i])),0)]
    }
    return results
  })
  console.log('Mesures audio hors ligne', results)
  assert.ok(Math.abs(results.original[0] - 0.1) < 0.001)
  assert.ok(results.techno[0] > results.techno[1] * 1.4)
  assert.ok(results.vocal[2] > results.vocal[1] * 1.25)
  for (const key of ['balanced','techno','vocal']) {
    assert.ok(results[key][3] > .7 && results[key][3] < .891)
    assert.ok(results[key][4] < 0.0001)
  }
})

test('Mix Night : basse profonde, aigus feutrés, résonance après la fin du son et volume maîtrisé', async t => {
  const page = await setup(t)
  const out = await page.evaluate(async () => {
    const { makeMix } = await import('/src/lib/equalizer.js')
    const play = async (key, fill) => {
      const rate = 48000, ctx = new OfflineAudioContext(2, rate * 3, rate), src = ctx.createBufferSource(), buf = ctx.createBuffer(2, rate, rate)
      for (let c = 0; c < 2; c++) buf.getChannelData(c).set(Float32Array.from({ length: rate }, (_, i) => fill(i / rate)))
      src.buffer = buf
      await makeMix(ctx, src, key, false)
      src.start()
      const x = (await ctx.startRendering()).getChannelData(0)
      const rms = (a, b) => Math.sqrt(x.slice(a * rate, b * rate).reduce((s, v) => s + v * v, 0) / ((b - a) * rate))
      return { during: rms(.5, .95), tail: rms(1.15, 1.6), late: rms(2.6, 2.95), peak: x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) }
    }
    const tone = (hz, a = .2) => s => a * Math.sin(2 * Math.PI * hz * s)
    const r = {}
    for (const key of ['original', 'techno', 'night']) r[key] = { bass: await play(key, tone(55)), voice: await play(key, tone(900)), high: await play(key, tone(11000)), loud: await play(key, tone(700, 1)) }
    return r
  })
  console.log('Night', JSON.stringify(out))
  const { night, original, techno } = out
  assert.ok(night.bass.during > original.bass.during * 1.15)
  assert.ok(night.high.during < original.high.during * .75)
  assert.ok(night.voice.tail > night.voice.during * .02 && night.voice.tail < night.voice.during * .3)
  assert.ok(night.voice.late < night.voice.tail / 5)
  assert.ok(night.bass.tail < night.bass.during * .03) // la basse reste nette
  assert.ok(techno.voice.tail < 1e-4)
  assert.ok(night.loud.peak < .9)
  // Le passe-pubs doit fabriquer exactement la même pièce que Boum.
  const room = file => readFileSync(file, 'utf8').match(/function makeRoom[\s\S]*?return send/)[0].replace(/\s+/g, ' ')
  assert.equal(room('extension/passe-pubs.js'), room('src/lib/equalizer.js'))
})

test('Console de mixage : un curseur crée « Perso », gardé après rechargement, et part vers YouTube', async t => {
  const page = await setup(t, true)
  await page.addInitScript(() => { window.gains = []; addEventListener('message', e => { if (e.data?.type === 'gain') gains.push(e.data) }) })
  await page.evaluate(async () => { await (await import('/tests/ui-fixture.jsx')).mountMix() })
  await page.getByRole('button', { name: 'Night' }).click()
  const bass = page.getByRole('slider', { name: 'Basses' })
  await bass.focus()
  await page.keyboard.press('ArrowDown')
  const mix = () => page.evaluate(() => [localStorage.getItem('boum-eq-profile'), JSON.parse(localStorage.getItem('boum-eq-custom'))])
  assert.deepEqual(await mix(), ['custom', { db: [9, -2.5, 0, -6], room: 0.5 }])
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowUp')
  assert.equal(await bass.getAttribute('aria-valuenow'), '10')
  await page.getByRole('slider', { name: 'Résonance' }).fill('40')
  assert.deepEqual((await mix())[1], { db: [10, -2.5, 0, -6], room: 0.4 })
  await page.getByRole('button', { name: 'Techno' }).click()
  await page.getByRole('button', { name: 'Perso' }).click()
  assert.equal(await bass.getAttribute('aria-valuenow'), '10')
  // Ce que Boum envoie au passe-pubs.
  await page.evaluate(() => { p.playList(list.slice(0, 1)) })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  const sent = async () => (await Promise.all(page.frames().slice(1).map(f => f.evaluate(() => window.gains || [])))).flat().filter(g => g.eq)
  for (let i = 0; i < 20 && !(await sent()).length; i++) await page.waitForTimeout(100)
  const last = (await sent()).pop()
  assert.deepEqual([last.eq, last.room], [[10, -2.5, 0, -6], 0.4])
  await page.reload()
  assert.deepEqual(await page.evaluate(async () => {
    const eq = await import('/src/lib/equalizer.js')
    return [eq.profile.value, eq.profiles.custom.db, eq.profiles.custom.room]
  }), ['custom', [10, -2.5, 0, -6], 0.4])
})

test('Swipe : un appui met en pause, deux appuis aiment sans couper le son, la barre avance l’extrait', async t => {
  const page = await setup(t)
  await page.route('https://api.deezer.com/**', route => {
    const url = new URL(route.request().url()), n = [...Array(8).keys()]
    const song = i => ({ id: 900 + i, title: 'Extrait ' + i, duration: 200, preview: preview, artist: { id: 50 + i, name: 'Artiste ' + i }, album: { id: 70 + i, title: 'Album ' + i } })
    const preview = origin + '/extrait.wav'
    const body = /\/chart/.test(url.pathname) ? { tracks: { data: n.map(song) }, albums: { data: [] }, artists: { data: [] }, playlists: { data: [] } } : { data: /tracks$/.test(url.pathname) ? n.map(song) : [{ id: 1, title: 'Radio', name: 'Genre' }] }
    return route.fulfill({ contentType: 'text/javascript', body: url.searchParams.get('callback') + '(' + JSON.stringify(body) + ')' })
  })
  await page.route(origin + '/extrait.wav', route => {
    const rate = 8000, n = rate * 20, wav = Buffer.alloc(44 + n, 128)
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + n, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(n, 40)
    return route.fulfill({ contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: wav })
  })
  await page.evaluate(async () => {
    for (const f of ['base', 'layout', 'views']) await import('/src/styles/' + f + '.css')
    const { mountApp } = await import('/tests/ui-fixture.jsx')
    await mountApp('swipe')
    document.querySelector('.app').parentElement.id = 'app'
    document.querySelectorAll('body > button').forEach(b => b.remove())
  })
  await page.locator('.sw-card.on .sw-title').waitFor()
  const start = page.locator('.sw-start')
  await page.waitForTimeout(500)
  if (await start.count()) await start.click()
  const zone = page.locator('.sw-card.on .sw-tap')
  await page.waitForTimeout(400)
  assert.equal(await zone.getAttribute('aria-label'), 'Pause')
  await zone.dblclick({ position: { x: 150, y: 250 } })
  await page.locator('.sw-burst').waitFor()
  await page.waitForTimeout(450)
  assert.equal(await page.evaluate(() => Object.keys(store.likes.value).length), 1)
  assert.equal(await zone.getAttribute('aria-label'), 'Pause')
  await zone.dblclick({ position: { x: 150, y: 250 } })
  await page.waitForTimeout(450)
  assert.equal(await page.evaluate(() => Object.keys(store.likes.value).length), 1) // jamais retiré par erreur
  await zone.click({ position: { x: 150, y: 250 } })
  await page.locator('.sw-paused').waitFor()
  const bar = await page.locator('.sw-card.on .sw-prog').boundingBox()
  await page.mouse.click(bar.x + bar.width * .75, bar.y + bar.height - 4)
  await page.waitForFunction(() => { const m = /scaleX\(([\d.]+)/.exec(document.querySelector('.sw-card.on .sw-prog i').style.transform); return m && Math.abs(m[1] - .75) < .05 })
  // Rien ne déborde : tout reste au-dessus des onglets et dans l'écran.
  const tabs = await page.locator('.tabbar').boundingBox()
  for (const sel of ['.sw-full', '.sw-rail', '.sw-prog']) { const b = await page.locator('.sw-card.on ' + sel).boundingBox(); assert.ok(b.y + b.height <= tabs.y + 1 && b.x + b.width <= 391, sel) }
})

test('Mixage, profils en direct sans relancer le fichier et volume nul conservé', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await store.saveBlob(list[0].id, await (await fetch(preview)).blob())
    await (await import('/tests/ui-fixture.jsx')).mountMix()
  })
  await page.getByText('Lecture', {exact:true}).first().click()
  await page.waitForFunction(() => __boum.audio.currentTime > .8 && p.playing.value)
  await page.getByText('Mix actif', { exact:true }).waitFor()
  await page.evaluate(() => { window.el = __boum.audio; window.at = el.currentTime })
  await page.getByRole('button',{name:'Techno'}).click()
  await page.getByRole('checkbox',{name:'Gain supplémentaire'}).check()
  await page.getByRole('button',{name:'Voix'}).click()
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('boum-eq-profile'), localStorage.getItem('boum-mix-boost'),
    el === __boum.audio, el.volume, el.currentTime >= at]), ['vocal','1',true,0,true])
  await page.getByRole('button',{name:'Original'}).click()
  assert.equal(await page.getByText('Mix actif').count(),0)
})

test('Mixage sur téléphone, la vidéo YouTube reste d’origine sans accord', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountMix()
    p.playList(list.slice(0, 1))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  await page.getByText('Lecteur YouTube intégré · son d’origine').waitFor()
  assert.deepEqual(await page.evaluate(() => [yt.ytMix.value, yt.ytEq.value, yt.ytGain.value]), [false, false, 0])
  await page.getByRole('checkbox', { name: 'Mixage des vidéos YouTube' }).check()
  assert.deepEqual(await page.evaluate(() => [yt.ytMix.value, localStorage.getItem('boum-yt-mix')]), [true, '1'])
})

test('Icône iPhone, lien vers Safari et installation sans plein écran sur test 2', { skip: engine !== 'chromium' }, async t => {
  const page = await setup(t)
  await page.evaluate(async () => { await (await import('/tests/ui-fixture.jsx')).mountSafari() })
  assert.equal(await page.locator('.safari-card').count(), 0)
  const phone = await browser.newPage({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 844 } })
  t.after(() => phone.close())
  await phone.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await phone.route(origin + '/test', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }))
  await phone.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await phone.goto(origin + '/test')
  await phone.evaluate(async () => { await (await import('/tests/ui-fixture.jsx')).mountSafari() })
  assert.equal(await phone.getByRole('link', { name: 'Ouvrir dans Safari' }).getAttribute('href'), origin + '/test')
  await phone.getByRole('button', { name: 'Masquer' }).click()
  assert.equal(await phone.locator('.safari-card').count(), 0)
  // La vraie page d'entrée, servie sous les deux adresses.
  const html = readFileSync('index.html', 'utf8').replace(/<script type="module".*<\/script>/, '').replace('</head>', '<link rel="manifest" href="./manifest.webmanifest"></head>')
  await phone.route(/\/boum\/(test2\/)?$/, route => route.fulfill({ contentType: 'text/html', body: html }))
  const count = () => phone.evaluate(() => [document.title, document.querySelectorAll('link[rel=manifest], meta[name$=web-app-capable]').length])
  await phone.goto(origin + '/boum/')
  assert.deepEqual(await count(), ['Boum', 3])
  await phone.goto(origin + '/boum/test2/')
  assert.equal((await count())[1], 0)
})

test('Réglages du morceau, mixage et arrière-plan depuis le grand lecteur', async t => {
  for (const desktop of [true, false]) {
    const page = await setup(t, desktop)
    await page.evaluate(async () => {
      const { mountPlayer, mountOverlays } = await import('/tests/ui-fixture.jsx')
      p.nowOpen.value = true
      mountPlayer()
      mountOverlays()
      p.playList(list.slice(0, 2))
    })
    await page.waitForFunction(() => p.playing.value)
    const btn = page.getByRole('button', { name: desktop ? 'Réglages' : 'Réglages du morceau', exact: true })
    await btn.click()
    if (desktop) assert.ok((await btn.boundingBox()).x > 1200)
    await page.getByRole('button', { name: 'Techno' }).click()
    assert.equal(await page.evaluate(() => localStorage.getItem('boum-eq-profile')), 'techno')
    await page.getByRole('tab', { name: 'Arrière-plan' }).click()
    await page.getByText(desktop ? /Garde juste Boum ouvert/ : /Continuer ma file dans Brave|Écouter sans YouTube/).first().waitFor()
    await page.getByRole('button', { name: 'Fermer' }).last().click()
    if (!desktop) {
      await page.locator('.np-background').click()
      await page.getByRole('heading', { name: 'Arrière-plan' }).waitFor()
    }
  }
})

test('Aléatoire, artistes espacés, titres récents plus loin et aucun titre perdu', async t => {
  const page = await setup(t)
  const r = await page.evaluate(async () => {
    const { smartShuffle, rank, altVersion } = await import('/src/lib/smart.js')
    const mk = (id, artist, title = 'Titre ' + id) => ({ id: 'dz:x' + id, src: 'deezer', artist, title, artistId: 'dz:' + artist })
    const all = Array.from({ length: 60 }, (_, i) => mk(i, i < 20 ? 'Alpha' : i < 35 ? 'Beta' : 'Solo' + i))
    const recent = all.slice(36, 46).map(tr => ({ t: tr, ts: Date.now() }))
    let stuck = 0, lost = 0, place = 0, same = 0, prev = ''
    for (let k = 0; k < 200; k++) {
      const s = smartShuffle(all, { session: recent })
      if (new Set(s.map(x => x.id)).size !== 60) lost++
      s.forEach((x, i) => { if (i && s[i - 1].artist === x.artist) stuck++ })
      place += recent.reduce((n, x) => n + s.indexOf(x.t), 0) / recent.length / 200
      const o = s.map(x => x.id).join(); if (o === prev) same++; prev = o
    }
    const src = [mk(1, 'A', 'Un'), { ...mk(2, 'B', 'Deux'), version: '(Live)' }, mk(3, 'C', 'Trois (Remix)'), mk(4, 'D', 'Live Forever'), mk(5, 'E', 'Cinq')]
    const ranked = rank([{ list: src, w: 1 }, { list: [mk(9, 'E', 'Cinq')], w: 1 }], { exclude: [src[0]] }).map(x => x.t.title).sort()
    return { stuck, lost, place, same, ranked, solo: smartShuffle(all.slice(0, 5)).length, alt: altVersion(src[3]) }
  })
  t.diagnostic('Place moyenne d’un titre entendu à l’instant : ' + r.place.toFixed(1) + ' sur 60')
  assert.deepEqual([r.stuck, r.lost, r.same, r.solo, r.alt], [0, 0, 0, 5, false])
  assert.ok(r.place > 38)
  assert.deepEqual(r.ranked, ['Cinq', 'Live Forever'])
})

test('Mixage, flux sans autorisation CORS repris avec le lecteur natif', async t => {
  const page = await setup(t)
  const data = await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch(preview)).arrayBuffer())))
  await page.route('https://api.audius.co/**', route => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1
    const headers = { 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': 'https://example.org' }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${data.length}`
    return route.fulfill({ status: range ? 206 : 200, headers, contentType: 'audio/wav', body: Buffer.from(data.slice(start, end + 1)) })
  })
  await page.evaluate(() => { list = [{...list[0], src:'audius', id:'au:test', yt:undefined}] })
  await page.click('button')
  await page.waitForFunction(() => p.playing.value && __boum.audio.currentTime > .2)
  assert.deepEqual(await page.evaluate(() => [p.mode.value,__boum.audio.crossOrigin,__boum.audio.volume]), ['stream',null,0])
})

test('SoundCloud, recherche, ajout, commandes, file et aucune recherche YouTube', async t => {
  const page = await setup(t)
  await page.route('https://soundcloud.com/oembed**', route => route.fulfill({ json: {
    title: 'Une piste by Boum', author_name: 'Boum',
    html: '<iframe src="https://w.soundcloud.com/player/?visual=true&url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F293"></iframe>'
  }}))
  await page.route('https://w.soundcloud.com/player/**', route => route.fulfill({contentType:'text/html', body:'<p>Lecteur</p>'}))
  await page.evaluate(async () => {
    window.widgets = []
    function Widget() {
      const events = {}
      const widget = {
        events, bind: (name, fn) => { events[name] = fn }, unbind: name => delete events[name],
        play: () => events.PLAY(), pause: () => events.PAUSE(),
        setVolume: v => { widget.volume = v }, seekTo: v => { widget.at = v },
        getDuration: cb => cb(198000)
      }
      widgets.push(widget)
      queueMicrotask(() => events.READY())
      return widget
    }
    Widget.Events = new Proxy({}, {get: (_, key) => key})
    window.SC = {Widget}
    await (await import('/tests/ui-fixture.jsx')).mountSoundCloud('Boum test')
  })
  const link = page.getByRole('link', {name:'Chercher sur SoundCloud'})
  assert.equal(await link.getAttribute('href'), 'https://soundcloud.com/search/sounds?q=Boum%20test')
  await page.getByRole('searchbox').fill('https://m.soundcloud.com/boum/test?utm_source=clipboard')
  await page.getByRole('button', {name:'Ajouter et écouter'}).click()
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'soundcloud')
  assert.ok(await page.locator('#soundcloud-player iframe').isVisible())
  assert.deepEqual(await page.evaluate(() => [p.current.value.id, p.current.value.title, p.dur.value,
    widgets[0].volume, !!store.tracks.value['sc:293'].added, p.excerptOnly(p.current.value), events]),
    ['sc:293','Une piste',198,0,true,false,[]])
  await page.getByRole('searchbox').fill('piste Boum')
  await page.getByText('Dans ta bibliothèque', {exact:true}).waitFor()
  await page.evaluate(() => { p.toggle(); p.seek(31) })
  assert.deepEqual(await page.evaluate(() => [p.playing.value,widgets[0].at]), [false,31000])
  await page.evaluate(() => {
    p.toggle()
    store.settings.value = {...store.settings.value, autoplay:true}
    yt.setEnergySaver(true)
    p.playNext({...p.current.value,id:'sc:294'})
    widgets[0].events.FINISH()
  })
  await page.waitForFunction(() => widgets.length === 2 && p.playing.value)
  await page.evaluate(() => widgets[1].events.ERROR())
  await page.waitForFunction(() => !p.loading.value && !p.playing.value)
  assert.deepEqual(await page.evaluate(() => [Object.keys(widgets[0].events), p.current.value.id, events, yt.ytQuota.value.s]), [[], 'sc:294', [], 0])
  assert.equal(await page.locator('#soundcloud-player iframe').count(),0)
})

test('SoundCloud, liens publics uniquement et aucune injection du HTML oEmbed', async t => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const { publicLink, resolveSoundCloud } = await import('/src/lib/sources/soundcloud.js')
    window.fetch = async () => ({ok:true, json:async () => ({title:'Fake',html:'<iframe src="https://example.org/?url=https://api.soundcloud.com/tracks/1"></iframe>'})})
    return [publicLink('https://soundcloud.com/artist/title/s-private'),publicLink('https://notsoundcloud.com/a/b'),
      publicLink('https://on.soundcloud.com/ABC?si=123'),await resolveSoundCloud('https://soundcloud.com/a/b').then(() => true, () => false)]
  })
  assert.deepEqual(result,[null,null,'https://on.soundcloud.com/ABC',false])
})

test('Éco prépare uniquement le suivant dans les 30 dernières secondes', async t => {
  const page = await setup(t)
  await page.evaluate(() => { yt.setEnergySaver(true); p.playList(list) })
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(() => p.seek(166))
  await page.waitForTimeout(500)
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
  await page.evaluate(() => p.seek(170))
  await page.waitForFunction(() => p.nextReady.value)
  assert.deepEqual(await page.evaluate(() => events), ['video0','video1'])
  await page.evaluate(() => p.seek(40))
  await page.waitForFunction(() => !yt.warmSig.value.length)
  await page.evaluate(() => p.seek(180))
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.current.value.id === list[1].id && p.playing.value)
  assert.deepEqual(await page.evaluate(() => events), ['video0','video1','video1'])
})

test('Recherche conserve le clavier et la saisie entre deux lettres', async t => {
  const page = await setup(t)
  await page.evaluate(async () => (await import('/tests/ui-fixture.jsx')).mountApp('search?tab=soundcloud'))
  const field = page.locator('.search-field input')
  await field.focus()
  await page.keyboard.type('n')
  await page.waitForFunction(() => location.hash.includes('q=n'))
  await page.waitForTimeout(150)
  assert.ok(await field.evaluate(e => e === document.activeElement))
  await page.keyboard.type('inho')
  await page.waitForFunction(() => location.hash.includes('q=ninho'))
  assert.equal(await field.inputValue(), 'ninho')
})

test('Blind familial, titres immédiats, artistes après 6 s et revanche', async t => {
  const page = await setup(t)
  await page.route('**/blindtest/Family.jsx*', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/["']\/src\/lib\/sync.js[^"']*["']/, '"/family-fixture.js"')
    await route.fulfill({ response, body })
  })
  await page.route('**/family-fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: `
    export const openRooms = {}, isFamilyMember = () => true, myUid = () => window.uid,
      joinRoom = async () => {}, leaveRoom = joinRoom, answerRoom = joinRoom,
      watchRoom = async (_, cb) => { window.setRoom = cb; cb(window.room); return () => {} },
      watchPlayers = async (_, cb) => { cb([]); return () => {} },
      createRoom = async data => { window.fresh = data; return 'NEXT' },
      updateRoom = async (_, patch) => { window.patch = patch }
  ` }))
  await page.evaluate(async () => {
    window.uid = 'host'
    window.room = { host:'host', theme:'Rap', round:0, status:'play', phase:'listen', at:Date.now(),
      rounds:list.slice(0,4).map(t => ({t, choices:list.slice(0,4)})) }
    await (await import('/tests/ui-fixture.jsx')).mountFamily()
  })
  await page.locator('.bt-choice-title').first().waitFor()
  assert.equal(await page.locator('.bt-choice-artist').count(), 0)
  await page.waitForTimeout(5500)
  assert.equal(await page.locator('.bt-choice-artist').count(), 0)
  await page.locator('.bt-choice-artist').first().waitFor()
  await page.evaluate(() => setRoom({...room, status:'end', phase:'end'}))
  await page.getByText('Revanche', {exact:true}).click()
  await page.waitForFunction(() => window.joined)
  assert.deepEqual(await page.evaluate(() => [joined,patch.rematch,fresh.theme,fresh.rounds.length]), ['NEXT','NEXT','Rap',4])
  await page.evaluate(async () => {
    window.uid='other'; window.joined=null; window.room = {...room,status:'end',phase:'end',rematch:'NEXT'}
    await (await import('/tests/ui-fixture.jsx')).mountFamily()
  })
  await page.getByText('Rejoindre la revanche').click()
  assert.equal(await page.evaluate(() => joined), 'NEXT')
})

test('Réseau mobile, les détails bloqués ne retardent plus le titre de dix secondes', async t => {
  const page = await setup(t)
  let searches = 0
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    if (route.request().url().includes('/videos?')) return
    searches++
    return route.fulfill({ json: { items: [{ id:{videoId:'videoNew'}, snippet:{title:'Titre 0', channelTitle:'Boum - Topic'} }] } })
  })
  await page.evaluate(() => p.playList([{...list[0],yt:null}]))
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value, null, {timeout: 5000})
  assert.equal(searches, 1)
  assert.deepEqual(await page.evaluate(() => events), ['videoNew'])
  t.diagnostic('Détails bloqués, lancement simulé en ' + Math.round(await page.evaluate(() => p.lastStart.value.full)) + ' ms')
})

test('Notice de réglages lisible sur petit écran et origine Drive correcte', async t => {
  const page = await setup(t)
  await page.setViewportSize({width:320,height:640})
  await page.evaluate(async () => (await import('/tests/ui-fixture.jsx')).mountApp('settings'))
  await page.locator('.guide > summary').click()
  const chapters = page.locator('.guide details')
  assert.equal(await chapters.count(),10)
  for (const chapter of await chapters.all()) {
    await chapter.locator('summary').click()
    assert.ok(await chapter.locator('ol').isVisible())
    assert.ok(await chapter.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  assert.ok((await page.locator('.guide').innerText()).includes('Blind test'))
  assert.ok((await page.locator('.guide').textContent()).includes(origin + '/*'))
})

test('Après la pub mobile, reprise du bon titre resté en pause sans recharger', async t => {
  const page = await setup(t)
  await page.evaluate(() => { window.__boumAdHold = true; p.playList(list.slice(0,1)) })
  await page.waitForFunction(() => yt.ytExtVer.value && active()?.id)
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => v.parentElement.classList.add('ad-showing'))
  await page.waitForFunction(() => yt.ytAd.value)
  await page.evaluate(() => { active().state(2); window.__boumAdHold = false })
  await frame.evaluate(() => v.parentElement.classList.remove('ad-showing'))
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value, null, {timeout: 4000})
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
  t.diagnostic('Avec pause après pub simulée, lancement en ' + Math.round(await page.evaluate(() => p.lastStart.value.full)) + ' ms')
})

test('Session mobile, un toucher puis reprise sans bouton sur le relais, même au retour', async t => {
  const page = await setup(t)
  await page.addStyleTag({ path:'src/styles/player.css' })
  await page.evaluate(() => {
    yt.ytVolume(1)
    window.allowSound = false
    YT.Player.prototype.isMuted = function () { return this.muted }
    YT.Player.prototype.unMute = function () {
      this.attempts = (this.attempts || 0) + 1
      if (this.id === 'video0' ? allowSound : this.attempts > 1) this.muted = false
    }
    p.playList(list.slice(0,2))
  })
  await page.waitForSelector('#yt-host.unlock')
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => { v.play = async () => {} })
  await page.evaluate(() => { window.allowSound = true })
  await frame.getByText('Activer le son').click()
  await page.waitForFunction(() => p.nextReady.value && p.playing.value)
  const left = await page.evaluate(() => +localStorage.getItem('boum-mobile-sound-until') - Date.now())
  assert.ok(left > 7190000 && left <= 7200000)
  await page.evaluate(() => {
    window.prompts = 0
    yt.ytNeedsTap.subscribe(v => { if (v) prompts++ })
    document.dispatchEvent(new Event('visibilitychange'))
    p.next()
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value && active().id === 'video1')
  assert.deepEqual(await page.evaluate(() => [prompts, active().muted, events]), [0,false,['video0','video1']])
})

test('Session mobile, la préférence survit au rechargement, expire et laisse le bouton en cas de refus', async t => {
  const page = await setup(t)
  await page.evaluate(() => yt.rememberSoundChoice())
  await page.reload()
  await page.evaluate(async () => {
    window.yt = await import('/src/lib/youtube.js')
    window.count = 0
    window.YT = {Player: class {
      constructor(id,opts) { this.ev=opts.events; setTimeout(() => this.ev.onReady(),0) }
      getPlayerState(){return this.id ? 1 : -1}
      getVideoData(){return {video_id:this.id}}
      loadVideoById({videoId}){this.id=videoId;this.t=0;this.ev.onStateChange({data:1})}
      getDuration(){return 200}
      getCurrentTime(){return this.t+=0.1}
      mute(){} isMuted(){return true} unMute(){count++} setVolume(){} stopVideo(){}
    }}
    yt.ytVolume(1)
    yt.ytLoad('video0',0,200)
  })
  await page.waitForFunction(() => yt.ytNeedsTap.value)
  assert.equal(await page.evaluate(() => count),2)
  await page.evaluate(() => {
    yt.ytStop()
    const now = Date.now()
    Date.now = () => now + 7200001
    window.count = 0
    yt.ytLoad('video1',0,200)
  })
  await page.waitForFunction(() => yt.ytNeedsTap.value)
  assert.equal(await page.evaluate(() => count),1)
})

test('Nouveau titre mobile, une seule requête pour une version studio exacte', async t => {
  const page = await setup(t)
  const calls = []
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url())
    calls.push(url.pathname.split('/').pop())
    return route.fulfill({ json:{items:[{id:{videoId:'videoNew'},snippet:{title:'Titre 0',channelTitle:'Boum - Topic',liveBroadcastContent:'none'}}]} })
  })
  await page.evaluate(() => p.playList([{...list[0],yt:null}]))
  await page.waitForFunction(() => yt.ytContent.value && p.playing.value)
  assert.deepEqual(calls,['search'])
  assert.deepEqual(await page.evaluate(() => events),['videoNew'])
  t.diagnostic('Nouveau titre exact, lecteur simulé en ' + Math.round(await page.evaluate(() => p.lastStart.value.full)) + ' ms')
})

test('Passe-pubs mobile, détecte la dernière plage déjà chargée sans requête', async t => {
  const page = await setup(t)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({contentType:'text/html',
    body:embed.replace('length: 1, start: () => 0, end: () => 40','length: 2, start: i => i ? 37 : 0, end: i => i ? 40 : 2')}))
  await page.evaluate(() => { window.__boumAdHold=true; p.playList(list.slice(0,1)) })
  await page.waitForFunction(() => yt.ytExtVer.value && active()?.id)
  const frame=page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => v.parentElement.classList.add('ad-showing'))
  await frame.waitForFunction(() => v.currentTime > 39, null, {timeout:3000})
  assert.equal(await page.evaluate(() => active().muted),true)
})

test('Passe-pubs mobile, avance dans la plage autorisée avec une marge de six secondes', async t => {
  const page = await setup(t)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({ contentType:'text/html',
    body:embed.replace('end: () => 40 } }','end: () => 3 } }, seekable: {value:{length:1,start:()=>0,end:()=>40}}') }))
  await page.evaluate(() => { window.__boumAdHold=true; p.playList(list.slice(0,1)) })
  await page.waitForFunction(() => yt.ytExtVer.value && active()?.id)
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => { v.currentTime = 0.4; v.parentElement.classList.add('ad-showing') })
  await frame.waitForFunction(() => v.currentTime === 34, null, {timeout:3000})
  assert.equal(await page.evaluate(() => active().muted),true)
})

test('Passe-pubs mobile, la piste publique tardive arrive pendant la première coupure', async t => {
  const page = await setup(t)
  await nativeFixture(page, false, true)
  await page.evaluate(() => { window.__boumAdHold=true; p.playList(list) })
  await page.waitForFunction(() => yt.ytExtVer.value && active()?.id)
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => v.parentElement.classList.add('ad-showing'))
  await page.waitForFunction(() => yt.ytAd.value)
  await frame.evaluate(() => { window.ytInitialPlayerResponse = window.pendingAudio })
  await page.waitForFunction(() => p.mode.value === 'native' && p.playing.value, null, {timeout:5000})
  assert.deepEqual(await page.evaluate(() => [events, previews, __boum.audio.volume]),[['Exemple0001'],0,0])
})

test('Session mobile, refus de démarrage avant confirmation puis reprise muette sans deuxième toucher', async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    yt.ytVolume(1)
    yt.rememberSoundChoice()
    window.prompts = 0
    yt.ytNeedsTap.subscribe(v => { if (v) prompts++ })
    YT.Player.prototype.playVideo = function () {
      if (!this.retried) {
        this.retried = true
        this.state(2)
        this.events.onAutoplayBlocked()
      } else {
        window.firstMuted = this.muted
        this.state(1)
      }
    }
    p.playList(list.slice(0,1))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  assert.deepEqual(await page.evaluate(() => [firstMuted, prompts, events]),[true,0,['video0']])
})

test('Fond mobile, une piste publiée après le démarrage reprend au même endroit', async t => {
  const page = await setup(t)
  await nativeFixture(page, false, true)
  await page.evaluate(() => { p.setBackgroundAudio(true); p.playList(list) })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  await page.evaluate(() => p.seek(3))
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => {
    window.ytInitialPlayerResponse = window.pendingAudio
    v.dispatchEvent(new Event('loadedmetadata'))
  })
  await page.waitForFunction(() => p.mode.value === 'native' && p.playing.value && __boum.audio.currentTime >= 3)
  assert.deepEqual(await page.evaluate(() => [yt.ytVisible.value,__boum.audio.volume,__boum.audio.crossOrigin,events]),[false,0,null,['Exemple0001']])
})

test('Fond mobile, le clip passe en audio au verrouillage sans changer le réglage vidéo', async t => {
  const page = await setup(t)
  await nativeFixture(page)
  await page.evaluate(() => { store.settings.value = {...store.settings.value,ytVideo:true}; p.playList(list) })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value && p.hasDirectAudio(list[0]))
  await page.evaluate(() => {
    p.seek(2)
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'native' && __boum.audio.currentTime >= 2)
  assert.deepEqual(await page.evaluate(() => [store.settings.value.ytVideo,yt.ytVisible.value,p.audioOnly.value]),[true,false,false])
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')) })
  assert.equal(await page.evaluate(() => p.mode.value),'native')
})

test('Fond mobile, une pause volontaire reste en pause même si le flux arrive', async t => {
  const page = await setup(t)
  await nativeFixture(page,false,true)
  await page.evaluate(() => p.playList(list))
  await page.waitForFunction(() => yt.ytContent.value && p.playing.value)
  await page.evaluate(() => p.pause())
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => { window.ytInitialPlayerResponse=window.pendingAudio; v.dispatchEvent(new Event('loadedmetadata')) })
  await page.waitForFunction(() => p.hasDirectAudio(list[0]))
  await page.evaluate(() => { Object.defineProperty(document,'hidden',{value:true}); document.dispatchEvent(new Event('visibilitychange')) })
  await page.waitForTimeout(300)
  assert.deepEqual(await page.evaluate(() => [p.playing.value,p.mode.value,__boum.audio.paused]),[false,'yt',true])
})

test('Fond mobile, mini-fenêtre dans le lecteur actif avec un vrai toucher', async t => {
  const page = await setup(t)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({ contentType:'text/html', body:embed.replace('window.actions = {}',`
    Object.defineProperty(document,'pictureInPictureEnabled',{value:true})
    v.requestPictureInPicture = async () => {
      Object.defineProperty(document,'pictureInPictureElement',{value:v})
      v.dispatchEvent(new Event('enterpictureinpicture'))
    }
    window.actions = {}`) }))
  await page.evaluate(async () => { await import('/tests/ui-fixture.jsx');p.playList(list.slice(0,1)) })
  await page.waitForFunction(() => yt.pipAvailable.value && yt.ytContent.value)
  await page.evaluate(async () => (await import('/tests/ui-fixture.jsx')).openBackground())
  await page.getByText('Utiliser la mini-fenêtre').click()
  await page.waitForSelector('#yt-host.unlock')
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.getByText('Mini-fenêtre',{exact:true}).click()
  await page.waitForFunction(() => yt.pipActive.value && !document.querySelector('#yt-host.unlock'))
  assert.equal(await page.evaluate(() => p.playing.value),true)
})

test('Fond mobile, la préparation en cours est conservée à la mise en veille', async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const data = YT.Player.prototype.getVideoData
    window.ad = true
    YT.Player.prototype.getVideoData = function () { return ad && this.id === 'video1' ? {video_id:'ad'} : data.call(this) }
    p.playList(list)
  })
  await page.waitForFunction(() => events.includes('video1') && yt.warmState('video1') === 'loading')
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
    window.ad=false
  })
  await page.waitForFunction(() => p.nextReady.value)
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && p.qi.value === 1)
  assert.deepEqual(await page.evaluate(() => events),['video0','video1'])
})

test('Fond mobile, le petit MP4 avec son est réservé au mode choisi et exclu en économie', async t => {
  const page = await setup(t)
  const requests = await nativeFixture(page,false,true)
  await page.evaluate(() => p.playList(list))
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.evaluate(() => {
    const canPlay = HTMLMediaElement.prototype.canPlayType
    HTMLMediaElement.prototype.canPlayType = function(m) { return m.startsWith('video/mp4') ? 'probably' : canPlay.call(this,m) }
    const data = pendingAudio.streamingData
    const base = {mimeType:'video/mp4; codecs="avc1.42001E, mp4a.40.2"',height:360,bitrate:250000,url:data.adaptiveFormats[1].url}
    data.adaptiveFormats = []
    data.formats = [{...base,signatureCipher:'x',bitrate:100,url:base.url+'&bad=1'}, {...base,height:720,bitrate:200,url:base.url+'&bad=2'},base]
    window.ytInitialPlayerResponse = pendingAudio
    v.dispatchEvent(new Event('loadedmetadata'))
  })
  await page.evaluate(() => {
    const canPlay = HTMLMediaElement.prototype.canPlayType
    HTMLMediaElement.prototype.canPlayType = function(m) { return m.startsWith('video/mp4') ? 'probably' : canPlay.call(this,m) }
    yt.setEnergySaver(true)
    p.setBackgroundAudio(true)
  })
  await page.waitForTimeout(300)
  assert.equal(requests.length,0)
  await page.evaluate(() => { p.setBackgroundAudio(false); yt.setEnergySaver(false); p.setBackgroundAudio(true) })
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'native' && __boum.audio.currentTime > 0)
  assert.ok(requests.length > 0 && !requests.some(u => u.includes('&bad=')))
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('boum-background-audio'),p.audioOnly.value,__boum.audio.volume]), ['1',false,0])
  assert.equal(await page.evaluate(() => { yt.setEnergySaver(true); return p.hasDirectAudio(list[0]) }),false)
})

test('Fond mobile, le lecteur du téléphone conserve la position et la file après activation', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await store.saveBlob(list[0].id, await (await fetch(preview)).blob())
    await import('/tests/ui-fixture.jsx')
    p.playList(list.slice(0,2))
  })
  await page.waitForFunction(() => p.playing.value && __boum.audio.currentTime > 0.4)
  await page.evaluate(async () => { p.seek(3); (await import('/tests/ui-fixture.jsx')).openBackground() })
  await page.getByRole('button',{name:/Priorité à l’arrière-plan/}).click()
  await page.waitForFunction(() => p.playing.value && __boum.audio.crossOrigin === null && __boum.audio.currentTime >= 3)
  assert.deepEqual(await page.evaluate(() => [p.backgroundAudio.value, p.qi.value, p.queue.value.length,p.audioOnly.value,__boum.audio.volume]), [true,0,2,false,0])
})

test('Fond mobile, le bouton Lecture du système atteint la vidéo même si Boum se croit en lecture', async t => {
  const page = await setup(t)
  await page.evaluate(() => p.playList(list.slice(0,1)))
  await page.waitForFunction(() => yt.ytContent.value && p.playing.value && yt.ytExtVer.value)
  const frame = page.frames().find(f => f.url().includes('/embed/'))
  await frame.waitForFunction(() => actions.play)
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{value:true})
    document.dispatchEvent(new Event('visibilitychange'))
    active().st=2
  })
  await frame.evaluate(() => { window.calls=0; v.play=async () => { window.calls++ }; actions.play({}) })
  await page.waitForFunction(() => active().st === 1)
  assert.equal(await frame.evaluate(() => window.calls),1)
  assert.deepEqual(await page.evaluate(() => events),['video0'])
})

test('Toute la file en un seul lien, dans l’ordre, complétée sans recherche', async t => {
  const page = await setup(t)
  const requests = []
  page.on('request', r => { if (r.url().includes('googleapis.com/youtube')) requests.push(r.url()) })
  const got = await page.evaluate(async () => {
    const q = await import('/src/lib/queue-link.js')
    const id = i => 'Exemple' + String(i).padStart(4, '0')
    list.forEach((x, i) => { x.yt = id(i) })
    list[3].yt = undefined
    store.settings.value = { ...store.settings.value, autoplay: true }
    p.queue.value = list.slice(0, 5); p.qi.value = 1
    store.logPlay(list[7], 60000, 'yt'); store.logPlay({ ...list[8], title: 'Titre 8 (Live)' }, 60000, 'yt')
    const r = q.queueForLink()
    const extra = q.fillIds(r.ids)
    store.settings.value = { ...store.settings.value, autoplay: false }
    const long = Array.from({ length: 70 }, (_, i) => ({ ...list[0], id: 'dz:9' + i, yt: id(100 + i) }))
    const none = q.fillIds(r.ids)
    p.queue.value = long; p.qi.value = 0
    return { ids: r.ids, missing: r.missing.map(x => x.id), extra, none, max: q.queueForLink().ids.length, url: q.linkFor(r.ids) }
  })
  assert.deepEqual(got, { ids: ['Exemple0001', 'Exemple0002', 'Exemple0004'], missing: ['dz:3'], extra: ['Exemple0007'], none: [], max: 50,
    url: 'https://www.youtube.com/watch_videos?video_ids=Exemple0001,Exemple0002,Exemple0004' })
  await page.evaluate(async () => { p.queue.value = list.slice(0, 3); p.qi.value = 0; (await import('/tests/ui-fixture.jsx')).openBackground() })
  const go = page.locator('.queue-go').first()
  assert.match(await go.innerText(), /Continuer ma file dans Brave\s+3 titres/)
  assert.ok(decodeURIComponent(await go.getAttribute('href')).includes('youtube.com/watch_videos?video_ids=Exemple0000,Exemple0001,Exemple0002'))
  assert.equal(requests.length, 0)
})

test('Relais externe mobile, lien public et file sans recherche, annulation sans coupure', async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { window.copied = text } } })
    list[0].yt = 'Exemple0001'
    list[2].yt = 'Exemple0003'
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(async () => { (await import('/tests/ui-fixture.jsx')).openBackground() })
  const link = page.getByText(ios ? 'Ouvrir dans Brave' : 'Ouvrir dans NewPipe', { exact: true })
  const href = decodeURIComponent(await link.locator('..').getAttribute('href'))
  assert.ok(href.startsWith(ios ? 'brave://open-url?url=https://www.youtube.com/watch?v=Exemple0001' : 'intent://www.youtube.com/watch?v=Exemple0001'))
  if (!ios) assert.ok(href.includes('package=org.schabi.newpipe;'))
  await page.locator('summary').filter({ hasText: 'copier les liens' }).click()
  await page.getByText('Copier les liens connus de la file').click()
  assert.deepEqual(await page.evaluate(() => copied.split('\n').map(l => new URL(l).searchParams.get('v'))), ['Exemple0001', 'Exemple0003'])
  await page.evaluate(() => document.addEventListener('click', e => e.preventDefault(), true))
  await link.click()
  assert.equal(await page.evaluate(() => p.playing.value), true)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => !p.playing.value, null, { timeout: 3000 })
})

test('Relais en erreur pendant une coupure, reprise unique sans perdre le titre actuel', async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const read = YT.Player.prototype.getVideoData
    window.block = true
    YT.Player.prototype.getVideoData = function () {
      return block && this.id === 'video4' ? { video_id: 'coupure' } : read.call(this)
    }
    window.relay = () => __boumYt.slots.find(s => s.warm?.id === 'video4')
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(() => p.playNow(list[4]))
  await page.waitForFunction(() => relay()?.warm.hadAd, null, { timeout: 4000 })
  await page.evaluate(() => relay().player.events.onError({ data: 5 }))
  await page.waitForFunction(() => events.filter(v => v === 'video4').length === 2, null, { timeout: 4000 })
  assert.deepEqual(await page.evaluate(() => [active().id, p.playing.value, p.pendingTrack.value.id]), ['video0', true, 'dz:4'])
  await page.evaluate(() => { block = false })
  await page.waitForFunction(() => active().id === 'video4' && p.playing.value, null, { timeout: 4000 })
  assert.equal(await page.evaluate(() => events.filter(v => v === 'video4').length), 2)
})

test('Reprise Boum, démarrage lent et lien corrigé depuis la dernière écoute', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { db } = await import('/src/lib/db.js')
    store.upsertTrack({ ...list[0], yt: 'corrige', ytBad: 'video0' })
    await db.kvSet('player', { queue: list, qi: 0, pos: 62 })
    await new Promise(resolve => setTimeout(resolve, 1000))
    await p.initPlayer()
    const load = YT.Player.prototype.loadVideoById
    YT.Player.prototype.loadVideoById = function (args) { window.start = args.startSeconds; load.call(this, args) }
  })
  assert.deepEqual(await page.evaluate(() => [p.current.value?.id, p.pos.value, events]), ['dz:0', 62, []])
  await page.evaluate(() => p.play())
  await page.waitForFunction(() => p.playing.value)
  assert.deepEqual(await page.evaluate(() => [active().id, start, yt.ytQuota.value.s || 0]), ['corrige', 62, 0])
})

test('Reprise Boum, la fermeture conserve le titre au-delà du 300e et sa position', async t => {
  const page = await setup(t)
  const saved = await page.evaluate(async () => {
    const { db } = await import('/src/lib/db.js')
    const q = Array.from({ length: 550 }, (_, i) => ({ ...list[0], id: 'dz:' + i, yt: 'v' + i }))
    p.playList(q, 377)
    p.seek(76)
    window.dispatchEvent(new Event('pagehide'))
    const s = await db.kvGet('player')
    return [s.queue.length, s.queue[s.qi].id, s.queue[s.qi + 1].id, s.pos]
  })
  assert.deepEqual(saved, [300, 'dz:377', 'dz:378', 76])
})

test('Reprise Boum, une restauration tardive ne remplace pas un nouveau choix', async t => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const { db } = await import('/src/lib/db.js')
    await db.kvSet('player', { queue: list, qi: 6, pos: 80 })
    const init = p.initPlayer()
    p.playList(list, 3)
    await init
    return p.current.value.id
  })
  assert.equal(result, 'dz:3')
})

test('Reprise Boum, reconnexion au premier plan et annulation par pause', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { db } = await import('/src/lib/db.js')
    await db.kvSet('player', { queue: list, qi: 2, pos: 32 })
    window.connected = false
    Object.defineProperty(navigator, 'onLine', { get: () => connected })
    await p.initPlayer()
    p.play()
  })
  await page.evaluate(() => {
    p.pause()
    window.connected = true
    window.dispatchEvent(new Event('online'))
  })
  assert.deepEqual(await page.evaluate(() => [p.loading.value, events]), [false, []])
  await page.evaluate(() => { window.connected = false; p.play() })
  await page.evaluate(() => {
    window.connected = true
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    window.dispatchEvent(new Event('online'))
  })
  assert.deepEqual(await page.evaluate(() => events), [])
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => p.playing.value)
  assert.deepEqual(await page.evaluate(() => [active().id, events.filter(id => id === 'video2').length]), ['video2', 1])
})

test('Reprise Boum, lecteur perdu en veille et pause volontaire respectée', async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const load = YT.Player.prototype.loadVideoById
    YT.Player.prototype.loadVideoById = function (args) { window.start = args.startSeconds; load.call(this, args) }
    p.playList(list)
  })
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(() => {
    p.seek(55)
    active().frame.remove()
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => p.playing.value && events.filter(id => id === 'video0').length === 2)
  assert.equal(await page.evaluate(() => start), 55)
  await page.evaluate(() => {
    p.pause()
    active().frame.remove()
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.deepEqual(await page.evaluate(() => [p.playing.value, p.loading.value]), [false, false])
})

test('Reprise Boum, un fichier local reprend après rechargement complet de la page', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    await store.saveBlob(list[0].id, await (await fetch(preview)).blob())
    list[0].duration = 10
    list = list.slice(0, 1)
  })
  await page.click('button')
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'file')
  await page.evaluate(() => { p.seek(3); p.pause() })
  await page.waitForFunction(async () => {
    const { db } = await import('/src/lib/db.js')
    return (await db.kvGet('player'))?.pos >= 3
  })
  await page.reload()
  await page.evaluate(async () => {
    const store = await import('/src/lib/store.js')
    window.p = await import('/src/lib/player.js')
    p.setVolume(0)
    await store.initStore()
    await p.initPlayer()
    document.querySelector('button').onclick = () => p.play()
  })
  assert.deepEqual(await page.evaluate(() => [p.current.value.id, p.playing.value, p.pos.value >= 3]), ['dz:0', false, true])
  await page.click('button')
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'file' && __boum.audio.currentTime > 3)
})

test('Passe-pubs, démarre même si YouTube refuse le script dans sa page', { skip: engine !== 'chromium' }, async t => {
  const page = await setup(t)
  const locked = embed.replace('<html>', `<html><meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">`)
    .replace(`<script>${script}</script>`, '')
  assert.ok(!locked.includes('passePubs'))
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({ contentType: 'text/html', body: locked }))
  await page.evaluate(() => { window.__boumAdHold = true })
  await page.click('button')
  await page.waitForFunction(() => active()?.id === 'video0')
  const frame = page.frames().find(f => f.url().startsWith('https://www.youtube.com/embed/'))
  assert.equal(await frame.evaluate(() => {
    try { const s = document.createElement('script'); s.textContent = 'window.__page = 1'; document.body.append(s) } catch {}
    return window.__page === 1
  }), false)
  // Comme un gestionnaire de scripts : exécution dans l'espace isolé de l'extension.
  const cdp = await page.context().newCDPSession(frame).catch(() => page.context().newCDPSession(page))
  const tree = (await cdp.send('Page.getFrameTree')).frameTree
  const all = f => [f.frame, ...(f.childFrames || []).flatMap(all)]
  const { id } = all(tree).find(f => f.url === frame.url())
  const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId: id, worldName: 'gestionnaire' })
  const run = () => cdp.send('Runtime.evaluate', { expression: script, contextId: executionContextId })
  assert.equal((await run()).exceptionDetails, undefined)
  assert.equal(await frame.evaluate(() => document.documentElement.getAttribute('data-boum-pubs')), '1.17')
  await run()
  await page.waitForFunction(() => yt.ytExtVer.value === '1.17')
  // Vrai média de 10 s : les valeurs simulées de la page sont invisibles depuis l'espace isolé.
  const wav = await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch(preview)).arrayBuffer())))
  const started = Date.now()
  await frame.evaluate(async (bytes) => {
    const real = document.createElement('video')
    real.muted = real.playsInline = true
    v.replaceWith(real)
    window.real = real
    real.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }))
    await real.play()
    real.parentElement.classList.add('ad-showing')
  }, wav)
  await frame.waitForFunction(() => real.currentTime > 9, null, { timeout: 4000 })
  t.diagnostic('Coupure de 10 s passée en ' + (Date.now() - started) + ' ms')
  await page.waitForFunction(() => yt.ytAd.value)
})

test('Gain YouTube, +8 dB mesurés dans le cadre actif, crêtes contenues et retour au son original', async t => {
  const page = await setup(t)
  // Vrai graphe Web Audio rendu hors ligne. Seules la vidéo et sa source sont simulées.
  const body = embed.replace('const v = document.querySelector', `
    window.AudioContext = class {
      constructor() {
        const ctx = window.offline = new OfflineAudioContext(1, 24000, 48000)
        Object.defineProperty(ctx, 'state', { value: 'running' })
        ctx.createMediaElementSource = () => {
          const s = ctx.createBufferSource()
          s.buffer = ctx.createBuffer(1, 24000, 48000)
          s.buffer.getChannelData(0).fill(0.1, 0, 12000)
          s.buffer.getChannelData(0).fill(1, 12000)
          s.start()
          return s
        }
        return ctx
      }
    }
    const v = document.querySelector`).replace('duration: { value: 40 }', `
      paused: { value: false },
      currentSrc: { get: () => window.compatible ? 'blob:' + location.origin + '/media' : 'https://other.invalid/file' },
      duration: { value: 40 }`)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({ contentType: 'text/html', body }))
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountMix()
    p.playList(list.slice(0, 1))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  await page.evaluate(() => localStorage.setItem('boum-mix', '{"day":"test"}'))
  await page.getByRole('checkbox', {name:'Gain supplémentaire'}).check()
  await page.getByRole('button', {name:'+8 dB'}).click()
  const frame = page.frames().find(f => f.url().startsWith('https://www.youtube.com/embed/'))
  assert.equal(await frame.evaluate(() => !!window.offline), false)
  await frame.evaluate(() => {
    window.compatible = true
    document.querySelector('video').dispatchEvent(new Event('playing'))
  })
  await page.getByText('YouTube · mix actif · +8 dB').waitFor()
  const [db, peak] = await frame.evaluate(async () => {
    const pcm = (await offline.startRendering()).getChannelData(0)
    return [20 * Math.log10(pcm[11000] / 0.1), pcm[22000]]
  })
  t.diagnostic('Gain ' + db.toFixed(2) + ' dB, crête ' + peak.toFixed(3))
  // Profil Équilibré sur un signal continu : +4,5 dB de grave, +8 dB de gain. Le limiteur en garde un peu sous le coude.
  assert.ok(db > 11.5 && db < 12.6)
  assert.ok(peak <= 0.891 && peak > 0.7)
  assert.equal(await page.evaluate(() => localStorage.getItem('boum-mix')), '{"day":"test"}')
  await page.evaluate(() => yt.setEnergySaver(true))
  await page.waitForFunction(() => yt.ytGain.value === 0)
  await page.evaluate(() => yt.setEnergySaver(false))
  await page.waitForFunction(() => yt.ytGain.value === 8)
  await page.evaluate(() => __boumAd(true))
  await page.waitForFunction(() => yt.ytGain.value === 0)
  await page.getByRole('button', { name: 'Original' }).click()
  await page.waitForFunction(() => yt.ytGain.value === 0)
  assert.deepEqual(await page.evaluate(() => [p.volume.value, events, localStorage.getItem('boum-mix-gain')]), [0, ['video0'], '8'])
})

test('Gain sur ordinateur, vidéo locale réelle à volume nul et retour sans rechargement', async t => {
  const page = await setup(t, true)
  const wav = await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch(preview)).arrayBuffer())))
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountMix()
    p.playList(list.slice(0, 1))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  const frame = page.frames().find(f => f.url().startsWith('https://www.youtube.com/embed/'))
  await page.route('https://www.youtube.com/local.wav', route => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1
    const headers = { 'Accept-Ranges': 'bytes' }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${wav.length}`
    return route.fulfill({ status: range ? 206 : 200, headers, contentType: 'audio/wav', body: Buffer.from(wav.slice(start, end + 1)) })
  })
  await frame.evaluate(async () => {
    const video = document.querySelector('video')
    video.muted = true
    video.volume = 0
    video.playsInline = true
    video.src = '/local.wav'
    await video.play()
  })
  await page.getByRole('checkbox', { name: 'Gain supplémentaire' }).check()
  await page.getByRole('button', { name: '+8 dB' }).click()
  await page.waitForFunction(() => yt.ytGain.value === 8 && yt.ytEq.value, null, {timeout: 3500})
  await page.getByRole('button', {name: '+5 dB'}).click()
  await page.waitForFunction(() => yt.ytGain.value === 5)
  await page.getByRole('checkbox', { name: 'Gain supplémentaire' }).uncheck()
  await page.waitForFunction(() => yt.ytGain.value === 0 && yt.ytEq.value)
  await page.getByText('YouTube · mix actif', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Original' }).click()
  await page.waitForFunction(() => !yt.ytEq.value)
  assert.deepEqual(await frame.evaluate(() => [v.volume, v.paused, v.muted]), [0, false, true])
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
})

test('Écran noir en éco, seul après trente secondes, un toucher rallume sans couper le son', async t => {
  const page = await setup(t)
  await page.clock.install()
  await page.evaluate(async () => {
    window.locks = 0
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { locks++; return { addEventListener() {}, release: async () => { locks-- } } } } })
    window.night = await import('/src/lib/night.js')
    await (await import('/tests/ui-fixture.jsx')).mountApp('')
    yt.setEnergySaver(true)
    p.queue.value = [{ id: 'dz:n1', src: 'deezer', title: 'Nuit', artist: 'Artiste', duration: 200 }]
    p.qi.value = 0; p.mode.value = 'yt'; p.playing.value = true
  })
  await page.clock.runFor(20000)
  await page.mouse.click(200, 5)
  await page.clock.runFor(20000)
  assert.equal(await page.evaluate(() => night.asleep.value), false)
  await page.clock.runFor(11000)
  await page.waitForSelector('.night')
  assert.deepEqual(await page.evaluate(() => [locks, getComputedStyle(document.querySelector('.tabbar')).visibility, !!document.querySelector('.mini')]), [1, 'hidden', false])
  await page.locator('.night').click()
  await page.waitForSelector('.night', { state: 'detached' })
  assert.deepEqual(await page.evaluate(() => [locks, p.playing.value, !!document.querySelector('.mini')]), [0, true, true])
  // Réglage coupé : plus rien d'automatique, le bouton du lecteur éco marche toujours.
  await page.evaluate(() => { night.setAutoNight(false); p.nowOpen.value = true })
  await page.clock.runFor(70000)
  assert.equal(await page.evaluate(() => night.asleep.value), false)
  await page.getByRole('button', { name: 'Écran noir' }).click()
  await page.waitForSelector('.night')
  // Boum a besoin d'un toucher : l'écran se rallume.
  await page.evaluate(() => { p.audioNeedsTap.value = true })
  await page.waitForSelector('.night', { state: 'detached' })
  await page.evaluate(() => { p.audioNeedsTap.value = false; p.playing.value = false; yt.setEnergySaver(false) })
})

test('Vignettes à la bonne taille et vidéo réduite seulement en éco', async t => {
  const page = await setup(t)
  const sizes = await page.evaluate(async () => {
    const { artSize } = await import('/src/components/ui.jsx')
    const u = 'https://cdn-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg'
    const n = (...a) => /\/(\d+)x/.exec(artSize(u, ...a))[1]
    const normal = [n(46), n(), n(undefined, true)]
    yt.setEnergySaver(true)
    const eco = [n(46), n(), n(undefined, true)]
    yt.setEnergySaver(false)
    return { normal, eco, other: artSize('https://i.ytimg.com/vi/x/hqdefault.jpg', 46) }
  })
  assert.deepEqual(sizes, { normal: ['250', '500', '1000'], eco: ['250', '250', '500'], other: 'https://i.ytimg.com/vi/x/hqdefault.jpg' })
})


test('Suivant en échec : nouvel essai tout seul, sans attendre le changement de titre', async (t) => {
  const page = await setup(t, true)
  await page.clock.install()
  await page.evaluate(() => {
    const load = YT.Player.prototype.playVideo
    window.panne = true
    YT.Player.prototype.playVideo = function () { if (panne && this.id === 'video1') return; return load.call(this) }
    p.playList(list.slice(0, 2))
  })
  for (let i = 0; i < 60 && await page.evaluate(() => yt.warmState('video1')) !== 'failed'; i++) await page.clock.runFor(500)
  assert.equal(await page.evaluate(() => yt.warmState('video1')), 'failed')
  await page.evaluate(() => { panne = false })
  for (let i = 0; i < 80 && await page.evaluate(() => yt.warmState('video1')) !== 'ready'; i++) await page.clock.runFor(500)
  assert.equal(await page.evaluate(() => yt.warmState('video1')), 'ready')
})

test('Survoler « Lire » ou « Lecture » prépare le titre avant le clic, à la bonne position', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(async () => {
    const { mountButtons } = await import('/tests/ui-fixture.jsx')
    mountButtons(list[4])
  })
  await page.getByRole('button', { name: 'Lire', exact: true }).hover()
  await page.waitForFunction(() => yt.warmState('video4') === 'ready')
  assert.equal(await page.evaluate(() => p.playing.value), false)
  // File restaurée à la réouverture : rien ne se charge avant le geste.
  await page.evaluate(async () => {
    await (await import('/src/lib/db.js')).db.kvSet('player', { queue: list.slice(5, 7), qi: 0, pos: 42 })
    await p.initPlayer()
  })
  await page.waitForTimeout(300)
  assert.equal(await page.evaluate(() => events.includes('video5')), false)
  await page.locator('.play-btn').hover()
  await page.waitForFunction(() => yt.warmState('video5') === 'ready')
  await page.locator('.play-btn').click()
  await page.waitForFunction(() => p.playing.value && active().id === 'video5' && yt.ytContent.value)
  assert.equal(await page.evaluate(() => events.filter(x => x === 'video5').length), 1)
  assert.ok(await page.evaluate(() => p.pos.value) >= 41)
})

test('Ordinateur : lecteurs ouverts vides à l’avance, puis réutilisés sans rien recréer', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(() => {
    window.made = []
    const Player = YT.Player
    YT.Player = class extends Player { constructor(id, opts) { made.push(opts.videoId || 'vide'); super(id, opts) } }
  })
  await page.evaluate(() => yt.openPlayers())
  const players = await page.evaluate(() => navigator.deviceMemory < 8 ? 4 : 5)
  assert.deepEqual(await page.evaluate(() => [made, events, yt.ytVisible.value, p.playing.value]), [Array(players).fill('vide'), [], false, false])
  await page.evaluate(() => p.playList(list.slice(0, 5)))
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value && yt.warmState('video1') === 'ready')
  // « Lire ensuite » : l'ancien suivant garde son lecteur.
  await page.evaluate(() => { const q = [...p.queue.value]; q.splice(1, 0, list[8]); p.queue.value = q })
  await page.waitForFunction(() => yt.warmState('video8') === 'ready')
  assert.deepEqual(await page.evaluate(() => Object.fromEntries(yt.warmSig.value.map(x => [x.id, x.role + ' ' + x.state]))),
    { video8: 'next ready', video1: 'hover ready' })
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => p.playing.value && active().id === 'video8' && yt.ytContent.value)
  assert.equal(await page.evaluate(() => events.filter(x => x === 'video1').length), 1)
  // Les deux lecteurs de secours s'ouvrent ensuite, vides, une fois que plus rien ne charge.
  const total = await page.evaluate(() => navigator.deviceMemory < 8 ? 4 : 7)
  await page.waitForFunction(n => made.length === n, total)
  assert.deepEqual(await page.evaluate(() => made), Array(total).fill('vide'))
})

test('Téléphone : aucun lecteur ouvert avant un choix', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => yt.openPlayers())
  assert.equal(await page.evaluate(() => document.querySelectorAll('#yt-host iframe').length), 0)
})

test('Test 3 dans Brave : installation proposée, réglage sans script et rien sur iPhone', { skip: engine !== 'chromium' }, async (t) => {
  const page = await setup(t, true)
  const card = page.locator('.safari-card')
  await page.evaluate(async () => { await (await import('/tests/ui-fixture.jsx')).mountBrave() })
  await card.getByText('Boum marche ici, sans rien installer.').waitFor()
  await page.getByText('Extension passe-pubs').waitFor()
  await page.evaluate(async () => {
    const b = await import('/src/lib/brave.js')
    b.isBrave.value = true
    const e = new Event('beforeinstallprompt', { cancelable: true })
    e.prompt = () => { window.asked = true }
    e.userChoice = Promise.resolve({ outcome: 'accepted' })
    dispatchEvent(e)
  })
  await page.getByText('Pubs bloquées par Brave').waitFor()
  assert.equal(await page.getByText('Extension passe-pubs').count(), 0)
  await page.getByText('Extension pour le gain et le mixage', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Activer' }).click()
  await page.getByText('brave://extensions').waitFor()
  await page.getByRole('button', { name: 'Recharger Boum' }).waitFor()
  await card.getByRole('button', { name: 'Installer Boum' }).click()
  assert.equal(await page.evaluate(() => asked), true)
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')))
  await card.waitFor({ state: 'detached' })
  // Les données de test 3 restent à part, avec leur propre titre.
  const html = readFileSync('index.html', 'utf8').replace(/<script type="module".*<\/script>/, '')
  await page.route(/\/boum\/test3\/$/, route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.goto(origin + '/boum/test3/')
  assert.deepEqual(await page.evaluate(() => { localStorage.setItem('boum-x', '1'); return [document.title, Object.keys(localStorage).includes('test3:boum-x')] }), ['Boum test 3', true])
})

test('Audius : même titre proposé une fois, jamais choisi sans un geste, remix écartés', async (t) => {
  const page = await setup(t, true)
  let asked = 0
  const hit = (id, title, name, duration) => ({ id, title, duration, user: { id: 'u' + id, name }, artwork: {}, is_streamable: true })
  await page.route('https://api.audius.co/v1/tracks/search**', route => {
    asked++
    route.fulfill({ json: { data: [hit('RMX', 'Essai Audius (Remix)', 'Artiste A', 200), hit('COV', 'Essai Audius', 'Quelqu’un', 200), hit('LONG', 'Essai Audius', 'Artiste A', 260), hit('BON', 'Artiste A - Essai Audius (feat. Zoé)', 'Artiste A', 201)] } })
  })
  const same = await page.evaluate(async () => {
    const { sameTrack } = await import('/src/lib/sources/audius.js')
    const r = (title, artist, duration) => ({ id: title, title, artist, duration })
    const t = { title: 'Loyal', artist: 'ODESZA', duration: 207 }
    return [[r('Loyal', 'ODESZA', 208)], [r('Loyal (Live)', 'ODESZA', 207)], [r('Loyal', 'Autre', 207)], [r('Loyal', 'ODESZA', 240)]].map(l => !!sameTrack(t, l))
  })
  assert.deepEqual(same, [true, false, false, false])
  const copies = await page.evaluate(async () => {
    const { sameCopy } = await import('/src/lib/sources/audius.js')
    const t = { title: 'Skyfall', artist: 'Adele', duration: 286 }
    return [['Adele_Skyfall_Ost_Skyfall', 286], ['Adele - Skyfall (Official Lyric Video) [DeumyOzKqgI]', 289], ['Skyfall', 286], ['Adele - Skyfall (Piano)', 286],
      ['Adele - Skyfall (Cover)', 286], ['Adele - Skyfall [Slowed + Reverb]', 286], ['Adele - Skyfall', 320], ['Adele - Hello', 286], ['DJ Truc - Adele Skyfall', 286]]
      .map(([title, duration]) => !!sameCopy(t, [{ title, duration, artist: 'Quelqu’un' }]))
      .concat(!!sameCopy({ title: 'Adele', artist: 'Adele', duration: 200 }, [{ title: 'Adele', duration: 200, artist: 'X' }]))
  })
  assert.deepEqual(copies, [true, true, false, false, false, false, false, false, false, false])
  await page.evaluate(async () => {
    window.song = { id: 'dz:777', src: 'deezer', title: 'Essai Audius', artist: 'Artiste A, Zoé', yt: 'aaaaaaaaaaa', ytPick: true, duration: 200 }
    await import('/src/lib/audius-find.js')
    ;(await import('/tests/ui-fixture.jsx')).mountOverlays()
    p.playList([song])
  })
  await page.getByText('Ce son est sur Audius, sans pub').waitFor({ timeout: 20000 })
  assert.equal(await page.evaluate(() => p.audioMatch(song)), null)
  await page.getByRole('button', { name: 'Écouter' }).click()
  await page.waitForFunction(() => p.audioMatch(song) === 'au:BON')
  await page.getByRole('button', { name: 'Annuler' }).click()
  await page.waitForFunction(() => p.audioMatch(song) === null)
  await page.waitForTimeout(9500)
  assert.equal(asked, 1)
})

test('Brave laisse passer une pub : rechargement proposé une seule fois, jamais ailleurs', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(async () => {
    window.b = await import('/src/lib/brave.js')
    await import('/src/lib/brave-ads.js')
    window.toasts = (await import('/src/components/toast.js')).toasts
    b.isBrave.value = false
    yt.ytAd.value = true
    yt.ytAd.value = false
  })
  assert.equal(await page.evaluate(() => toasts.value.length), 0)
  assert.equal(await page.evaluate(() => { b.isBrave.value = true; yt.ytAd.value = true; return toasts.value[0]?.action.label }), 'Recharger Boum')
  assert.equal(await page.evaluate(() => { toasts.value = []; yt.ytAd.value = false; yt.ytAd.value = true; return toasts.value.length }), 0)
})

test('Titre lent sans pub : la musique en cours continue jusqu’au démarrage du suivant', async (t) => {
  const page = await setup(t, true)
  await page.clock.install()
  await page.evaluate(() => {
    const load = YT.Player.prototype.playVideo
    window.lent = true
    YT.Player.prototype.playVideo = function () { if (lent && this.id === 'video4') { window.relais = this; return this.state(3) } return load.call(this) }
    p.playList(list)
  })
  for (let i = 0; i < 30 && !await page.evaluate(() => p.playing.value); i++) await page.clock.runFor(200)
  await page.evaluate(() => p.playNow(list[4]))
  const now = () => page.evaluate(() => [active().id, p.playing.value, p.pendingTrack.value?.id, events.filter(v => v === 'video4').length])
  // 20 s sans rien : avant, tout était coupé (4,5 s) ou rechargé (12 s).
  for (let i = 0; i < 40; i++) await page.clock.runFor(500)
  assert.deepEqual(await now(), ['video0', true, 'dz:4', 1])
  await page.evaluate(() => { lent = false; relais.playVideo() })
  for (let i = 0; i < 20 && await page.evaluate(() => active().id) !== 'video4'; i++) await page.clock.runFor(250)
  assert.deepEqual(await now(), ['video4', true, undefined, 1])
  // Toujours rien après deux essais : le morceau actuel continue.
  await page.evaluate(() => {
    const load = YT.Player.prototype.playVideo
    YT.Player.prototype.playVideo = function () { if (this.id === 'video3') return; return load.call(this) }
    p.playNow(list[3])
  })
  for (let i = 0; i < 116; i++) await page.clock.runFor(500)
  assert.deepEqual(await page.evaluate(() => [active().id, p.playing.value, p.pendingTrack.value]), ['video4', true, null])
})

test('Vérification rapide sur ordinateur : son immédiat pour le morceau, jamais pour une pub', async (t) => {
  for (const desktop of [true, false]) {
    const page = await setup(t, desktop)
    const run = (bar) => page.evaluate(async (bar) => {
      p.playList(list.slice(0, 1))
      while (!active()?.id) await new Promise(r => setTimeout(r, 20))
      const x = active()
      x.pauseVideo()
      x.playerInfo = { duration: 200, progressState: { duration: bar, current: 0 } }
      x.muted = true
      x.t = 0
      x.getCurrentTime = () => 0
      x.playVideo()
      return x.muted
    }, bar)
    // Barre de 6 s pour un titre de 200 s : c'est une pub, le son reste coupé.
    assert.equal(await run(6), true)
    await page.reload().catch(() => {})
    const again = await setup(t, desktop)
    const muted = await again.evaluate(async () => {
      const load = YT.Player.prototype.loadVideoById
      YT.Player.prototype.loadVideoById = function (o) { this.playerInfo = { duration: 200, progressState: { duration: 200, current: 0 } }; this.getCurrentTime = () => 0; return load.call(this, o) }
      p.playList(list.slice(0, 1))
      while (!active()?.id) await new Promise(r => setTimeout(r, 20))
      return active().muted
    })
    // Le téléphone attend encore que la position avance.
    assert.equal(muted, !desktop)
  }
})

test('Aide simple : les bonnes étapes sur iPhone, Android et ordinateur, sans rien imposer', { skip: engine !== 'chromium' }, async (t) => {
  const cases = [
    ['iphone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 390, 'Installer Userscripts', 'Installer Brave'],
    ['iphone-chrome', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1', 390, 'Ouvrir dans Safari', 'Installer Userscripts'],
    ['android', 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 360, 'Ouvrir Boum dans Brave', 'Installer Userscripts'],
    ['ordinateur', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 1280, 'Copier l’adresse', 'Installer Userscripts']
  ]
  for (const [name, userAgent, width, wanted, absent] of cases) {
    const page = await browser.newPage({ userAgent, viewport: { width, height: 844 }, hasTouch: width < 1000 })
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.route(origin + '/test', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body></body>' }))
    await page.goto(origin + '/test')
    await page.evaluate(async () => { await (await import('/tests/ui-fixture.jsx')).mountHelp() })
    await page.getByRole('button', { name: 'Voir l’aide simple' }).click()
    const help = page.locator('.help')
    await help.getByText('Boum marche ici, comme il est.').waitFor()
    assert.equal(await help.getByText(wanted, { exact: true }).count(), 1, name)
    assert.equal(await help.getByText(absent, { exact: true }).count(), 0, name)
    // Depuis Chrome sur Android, jamais d'icône qui garderait les pubs.
    if (name === 'android') {
      await page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => {}; dispatchEvent(e) })
      await help.getByText('Ajoute l’icône depuis Brave').waitFor()
      assert.equal(await help.getByRole('button', { name: 'Installer Boum' }).count(), 0)
    }
    if (name === 'iphone') await help.getByText('le passe-pubs ne marche pas').waitFor()
    // Gros boutons, texte lisible, rien qui dépasse.
    const size = await help.evaluate(el => ({ font: parseFloat(getComputedStyle(el).fontSize), small: Math.min(...[...el.querySelectorAll('.help-btn')].map(b => b.offsetHeight)), over: el.scrollWidth - el.clientWidth }))
    assert.ok(size.font >= 17 && size.small >= 48 && size.over <= 0, name + ' ' + JSON.stringify(size))
    if (process.env.BOUM_CAPTURES) await page.waitForTimeout(600).then(() => help.screenshot({ path: process.env.BOUM_CAPTURES + '/aide-' + name + '.png' }))
    await page.evaluate(async () => { (await import('/src/lib/brave.js')).isBrave.value = true })
    if (!name.startsWith('iphone')) {
      await help.getByText('Brave enlève les pubs. Rien à faire.').waitFor()
      if (name === 'android') await help.getByRole('button', { name: 'Installer Boum' }).waitFor()
    }
    await page.close()
  }
})

test('Téléphone : lecteur avec moins de pubs, titre en attente préparé à l’ouverture, ordinateur inchangé', async (t) => {
  for (const desktop of [false, true]) {
    const page = await setup(t, desktop)
    const host = await page.evaluate(async () => {
      const Old = YT.Player
      window.hosts = []
      YT.Player = class extends Old { constructor(id, o) { super(id, o); hosts.push(o.host || '') } }
      p.playList(list.slice(0, 1))
      while (!hosts.length) await new Promise(r => setTimeout(r, 20))
      return hosts[0]
    })
    assert.equal(host, desktop ? '' : 'https://www.youtube-nocookie.com')
  }
  const page = await setup(t)
  await page.evaluate(async () => {
    const { kvSet } = (await import('/src/lib/db.js')).db
    await kvSet('player', { queue: list.slice(0, 2), qi: 0, pos: 0 })
    await p.initPlayer()
  })
  await page.waitForFunction(() => yt.warmState('video0') === 'ready')
  assert.equal(await page.evaluate(() => p.playing.value), false)
  await page.evaluate(() => p.toggle())
  await page.waitForFunction(() => p.playing.value && active().id === 'video0')
  assert.equal(await page.evaluate(() => events.filter(v => v === 'video0').length), 1)
})

test('Téléphone : une page ouverte prépare son premier titre, et le toucher trop tôt reprend sans recommencer', async (t) => {
  const page = await setup(t)
  const prep = await page.evaluate(async () => {
    yt.energySaver.value = true
    p.pagePrep(list[0])
    const eco = yt.warmState('video0')
    yt.energySaver.value = false
    // Une pub joue : le lecteur annonce une autre vidéo.
    const data = YT.Player.prototype.getVideoData
    window.ad = true
    YT.Player.prototype.getVideoData = function () { return ad ? { video_id: 'ad' } : data.call(this) }
    p.pagePrep(list[0])
    await new Promise(r => setTimeout(r, 300))
    return [eco || null, yt.warmState('video0'), p.playing.value]
  })
  assert.deepEqual(prep, [null, 'loading', false])
  // Touché pendant la préparation : la vidéo n'est chargée qu'une seule fois.
  await page.evaluate(async () => { p.playList(list.slice(0, 2)); await new Promise(r => setTimeout(r, 200)); window.ad = false })
  await page.waitForFunction(() => p.playing.value && active().id === 'video0' && yt.ytContent.value)
  assert.equal(await page.evaluate(() => events.filter(v => v === 'video0').length), 1)
  // Pendant l'écoute, le seul relais reste au titre suivant.
  await page.waitForFunction(() => yt.warmState('video1') === 'ready')
  assert.equal(await page.evaluate(async () => { p.pagePrep(list[3]); await new Promise(r => setTimeout(r, 100)); return yt.warmState('video1') }), 'ready')
})

test('Téléphone sans passe-pubs : une longue pub rouvre le titre dans un lecteur neuf, 3 fois au plus', async (t) => {
  for (const [ads, opened, script] of [[1, 2], [9, 4], [9, 1, true]]) {
    const page = await setup(t)
    // La fausse page YouTube des tests contient le passe-pubs : la remplacer par une page vide.
    if (!script) await page.route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html', body: '' }))
    await page.evaluate((ads) => {
      const Old = YT.Player
      window.made = 0
      YT.Player = class extends Old {
        constructor(id, o) { super(id, o); this.n = ++made }
        get playerInfo() {
          const ad = this.n <= ads
          return { duration: 200, currentTime: this.t, progressState: { duration: ad ? 30 : 200, current: this.t } }
        }
      }
      p.playList(list.slice(0, 1))
    }, ads)
    if (ads === 1) await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
    else {
      await page.waitForFunction(n => made === n, opened)
      await page.waitForTimeout(3500)
      assert.equal(await page.evaluate(() => yt.ytContent.value), false)
    }
    assert.equal(await page.evaluate(() => made), opened)
  }
})

test('Téléphone : un démarrage lent n’est pas relancé, et une erreur de l’ancien titre garde le titre demandé', async (t) => {
  const page = await setup(t)
  await page.clock.install()
  await page.evaluate(() => {
    const play = YT.Player.prototype.playVideo
    window.lent = true
    YT.Player.prototype.playVideo = function () { if (lent && this.id === 'video0') return this.state(3); return play.call(this) }
    p.playList(list.slice(0, 1))
  })
  for (let i = 0; i < 40; i++) await page.clock.runFor(500)
  assert.deepEqual(await page.evaluate(() => [events.filter(v => v === 'video0').length, p.loading.value, p.mode.value]), [1, true, 'yt'])
  await page.evaluate(() => { lent = false; active().playVideo() })
  for (let i = 0; i < 20 && !await page.evaluate(() => p.playing.value); i++) await page.clock.runFor(250)
  // Un autre titre est demandé, puis le lecteur de l'ancien a une erreur.
  await page.evaluate(() => {
    const play = YT.Player.prototype.playVideo
    window.lent = true
    YT.Player.prototype.playVideo = function () { if (lent && this.id === 'video4') return this.state(3); return play.call(this) }
    p.playNow(list[4])
  })
  await page.clock.runFor(1000)
  assert.equal(await page.evaluate(() => p.pendingTrack.value?.id), 'dz:4')
  await page.evaluate(() => { active().events.onError({ data: 5 }) })
  await page.clock.runFor(200)
  await page.evaluate(() => { lent = false; active().playVideo() })
  for (let i = 0; i < 20 && !await page.evaluate(() => p.playing.value); i++) await page.clock.runFor(250)
  assert.deepEqual(await page.evaluate(() => [p.current.value.id, active().id, p.playing.value, events.filter(v => v === 'video0').length]), ['dz:4', 'video4', true, 1])
})

test('Arrière-plan : un état clair, deux choix, le reste replié', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const lock = await import('/src/lib/lockscreen.js')
    const one = (i) => [{ id: 'au:libre' + i, src: 'audius', artist: 'Libre', title: 'Son', duration: 200 }]
    lock.freeTracks.value = Object.fromEntries(lock.STYLES.map(([, g], i) => [g, one(i)]))
    list.forEach((x, i) => { x.yt = 'Exemple000' + i })
    p.playList(list.slice(0, 3))
  })
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(async () => { (await import('/tests/ui-fixture.jsx')).openBackground(true) })
  await page.getByText('Ce titre s’arrête quand tu éteins l’écran.').waitFor()
  assert.equal(await page.locator('.sheet .openin-btn:visible').count(), 1)
  assert.equal(await page.locator('.sheet .style-pick:visible .chip').count(), 7)
  if (process.env.BOUM_CAPTURES) { await page.waitForTimeout(500); await page.screenshot({ path: process.env.BOUM_CAPTURES + '/fond-style.png' }) }
  await page.evaluate(() => store.addToLibrary([{ id: 'au:amoi', src: 'audius', artist: 'Moi', title: 'Gardé', duration: 200 }]))
  await page.getByText('Écouter mes titres sans YouTube').waitFor()
  assert.equal(await page.locator('.sheet .openin-btn:visible').count(), 2)
  const box = await page.locator('.sheet').evaluate(el => [el.scrollWidth - el.clientWidth, el.innerText.split(/\s+/).length])
  assert.ok(box[0] <= 0 && box[1] < 75, JSON.stringify(box))
  if (process.env.BOUM_CAPTURES) { await page.waitForTimeout(500); await page.screenshot({ path: process.env.BOUM_CAPTURES + '/fond.png' }) }
  await page.getByText('Autres options').click()
  await page.getByText('Priorité à l’arrière-plan').waitFor()
})

test('Ordinateur : le suivant se prépare aussi quand Boum est caché, jamais sur téléphone', async (t) => {
  for (const desktop of [true, false]) {
    const page = await setup(t, desktop)
    await page.evaluate(() => {
      const load = YT.Player.prototype.loadVideoById
      window.queueLater = list.slice(0, 3)
      p.playList(list.slice(0, 1))
    })
    await page.waitForFunction(() => p.playing.value)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      p.queue.value = queueLater
    })
    if (desktop) await page.waitForFunction(() => yt.warmState('video1') === 'ready')
    else { await page.waitForTimeout(1500); assert.equal(await page.evaluate(() => yt.warmState('video1')), null) }
  }
})

test('Audius : le message revient à la visite suivante, et la pastille reste affichée', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    localStorage.setItem('boum-audius-vus3', JSON.stringify({ 'dz:0': ['au:BON', Date.now()] }))
    yt.setEnergySaver(false)
    await import('/src/lib/audius-find.js')
    const f = await import('/tests/ui-fixture.jsx')
    p.nowOpen.value = true
    f.mountPlayer(); f.mountOverlays()
    p.playList(list.slice(0, 1))
  })
  await page.getByText('Ce son est sur Audius, sans pub').waitFor({ timeout: 11000 })
  const pill = page.getByRole('button', { name: 'Sur Audius, sans pub' }).first()
  await pill.waitFor()
  await pill.click()
  await page.waitForFunction(() => p.audioMatch(p.current.value) === 'au:BON')
})

test('Pub du titre demandé coupée : le suivant et le survolé partent sans attendre qu’il joue', async (t) => {
  for (const playingFirst of [false, true]) {
    const page = await setup(t, true)
    const cut = () => Promise.all(page.frames().slice(1).map(f => f.evaluate(() => parent.postMessage({ source: 'boum-pubs', v: 2, type: 'end', ms: 300 }, '*')).catch(() => {})))
    await page.evaluate(first => {
      const get = YT.Player.prototype.getVideoData
      window.pub = true
      YT.Player.prototype.getVideoData = function () { return pub && this.id === 'video2' ? { video_id: 'coupure' } : get.call(this) }
      if (first) p.playList(list.slice(0, 1))
    }, playingFirst)
    if (playingFirst) await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
    await page.evaluate(() => p.playList(list.slice(2, 4)))
    await page.waitForFunction(() => events.includes('video2'))
    await page.evaluate(() => p.hoverPrep(list[5]))
    await page.waitForTimeout(300)
    assert.deepEqual(await page.evaluate(() => [events.includes('video3'), events.includes('video5')]), [false, false]) // le titre demandé d'abord
    await cut()
    await page.waitForFunction(() => events.includes('video5') && (events.includes('video3') || !p.loading.value))
    assert.equal(await page.evaluate(() => events.filter(x => x === 'video2').length), 1)
    await page.evaluate(() => { window.pub = false })
    await page.waitForFunction(() => p.playing.value && !p.loading.value && p.current.value.id === 'dz:2' && yt.warmState('video3') === 'ready')
    assert.deepEqual(await page.evaluate(() => ['video2', 'video3', 'video5'].map(id => events.filter(x => x === id).length)), [1, 1, 1])
  }
})

test('Survol : passer sur un autre titre ne jette pas la préparation en cours', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(() => {
    const get = YT.Player.prototype.getVideoData
    window.pub = true
    YT.Player.prototype.getVideoData = function () { return pub && ['video4', 'video5'].includes(this.id) ? { video_id: 'coupure' } : get.call(this) }
    p.playList(list.slice(0, 3))
  })
  await page.waitForFunction(() => p.playing.value && yt.warmState('video1') === 'ready')
  await page.evaluate(() => p.hoverPrep(list[4]))
  await page.waitForFunction(() => yt.warmState('video4') === 'loading')
  await page.waitForTimeout(400)
  await page.evaluate(() => p.hoverPrep(list[5]))
  await page.waitForTimeout(400)
  await page.evaluate(() => p.hoverPrep(list[4]))
  await page.evaluate(() => { window.pub = false })
  await page.waitForFunction(() => yt.warmState('video4') === 'ready' && yt.warmState('video5') === 'ready')
  // Un seul chargement par titre : la pub ne repart jamais de zéro. Le suivant reste prêt.
  assert.deepEqual(await page.evaluate(() => [events.filter(x => x === 'video4').length, events.filter(x => x === 'video5').length, yt.warmState('video1')]), [1, 1, 'ready'])
})

test('Ordinateur : un titre demandé prend la main sans pause ni retour, et attend en pause si l’on annule', async (t) => {
  const page = await setup(t, true)
  const calls = await page.evaluate(async () => {
    const w = ms => new Promise(r => setTimeout(r, ms)), until = async f => { while (!f()) await w(20) }
    const log = window.moves = []
    for (const k of ['pauseVideo', 'seekTo']) { const old = YT.Player.prototype[k]; YT.Player.prototype[k] = function (...a) { log.push(k + ' ' + this.id); return old.apply(this, a) } }
    p.playList(list.slice(0, 1))
    await until(() => p.playing.value && yt.ytContent.value)
    p.playNow(list[2]) // demandé pendant l'écoute
    await until(() => p.current.value.id === 'dz:2' && yt.ytContent.value)
    const direct = log.includes('pauseVideo video2')
    p.hoverPrep(list[3]) // seulement survolé
    await until(() => yt.warmState('video3') === 'ready')
    // Demandé, puis abandonné : il ne continue pas à jouer en cachette.
    yt.prioritizeVideo('video4')
    p.hoverPrep(list[4])
    await until(() => yt.warmState('video4') === 'ready')
    const before = log.includes('pauseVideo video4')
    await w(600)
    return [direct, log.filter(x => x.endsWith('video3')), before, log.includes('pauseVideo video4')]
  })
  assert.deepEqual(calls, [false, ['pauseVideo video3', 'seekTo video3'], false, true])
})

test('Ordinateur : un titre préparé est prêt dès « lecture » avec la bonne barre, jamais avec celle d’une pub', async (t) => {
  const page = await setup(t, true)
  const r = await page.evaluate(async () => {
    const T = i => ({ ...list[0], id: 'dz:5' + i, title: 'V' + i, yt: 'vite' + i }), wait = ms => new Promise(r => setTimeout(r, ms))
    const until = async f => { const t = Date.now(); while (!f() && Date.now() - t < 5000) await wait(10) }
    p.playList([T(0)])
    await until(() => p.playing.value && yt.ytContent.value)
    // Horloge figée : seules la barre de YouTube et l'annonce « lecture » peuvent décider.
    const essai = async (i, barre) => {
      p.hoverPrep(T(i))
      const sl = () => __boumYt.slots.find(s => s.warm?.id === 'vite' + i)
      await until(() => sl()?.warm.started)
      const w = sl().warm, pl = sl().player
      pl.getCurrentTime = () => 0
      pl.getPlayerState = () => 1
      Object.defineProperty(pl, 'playerInfo', { configurable: true, get: () => ({ duration: 200, currentTime: 0, progressState: { current: 0, duration: barre } }) })
      w.burst()
      await wait(400)
      return w.state
    }
    return [await essai(1, 200), await essai(2, 15)]
  })
  assert.deepEqual(r, ['ready', 'loading'])
})

test('Ordinateur : un titre prêt n’est pas jeté tant qu’un lecteur de secours est libre', async (t) => {
  const page = await setup(t, true)
  if (await page.evaluate(() => navigator.deviceMemory < 8)) return // pas de lecteur de secours
  const loads = await page.evaluate(async () => {
    const T = i => ({ ...list[0], id: 'dz:6' + i, title: 'G' + i, yt: 'garde' + i }), until = async f => { const t = Date.now(); while (!f() && Date.now() - t < 5000) await new Promise(r => setTimeout(r, 20)) }
    p.playList([T(0), T(9)])
    await until(() => p.playing.value && yt.warmState('garde9') === 'ready')
    for (const i of [1, 2, 3, 4, 5]) { p.hoverPrep(T(i)); await until(() => yt.warmState('garde' + i) === 'ready') }
    const plein = yt.hasRoom()
    p.hoverPrep(T(1))
    await new Promise(r => setTimeout(r, 300))
    return [events.filter(x => x === 'garde1').length, [1, 2, 3, 4, 5, 9].map(i => yt.warmState('garde' + i)), plein]
  })
  assert.deepEqual(loads, [1, Array(6).fill('ready'), false])
})

test('Ordinateur : une page ouverte prépare son premier titre, sans gêner le suivant ni la souris', async (t) => {
  const page = await setup(t, true)
  if (await page.evaluate(() => navigator.deviceMemory < 8)) return // pas de lecteur de secours
  // Rien ne joue : prêt sans survol, puis lancé sans recharger la vidéo.
  await page.evaluate(() => p.pagePrep(list[3]))
  await page.waitForFunction(() => yt.warmState('video3') === 'ready')
  assert.equal(await page.evaluate(() => p.playing.value), false)
  await page.evaluate(() => p.playList(list.slice(3, 5)))
  // Pendant qu'un titre charge, la page attend son tour.
  await page.waitForFunction(() => p.playing.value && p.current.value.id === 'dz:3' && yt.warmState('video4') === 'ready')
  assert.equal(await page.evaluate(() => events.filter(x => x === 'video3').length), 1)
  assert.equal(await page.evaluate(() => { p.loading.value = true; const r = p.pagePrep(list[0]); p.loading.value = false; return r + ' ' + yt.warmState('video0') }), 'busy null')
  // Pages ouvertes à la suite pendant l'écoute : le suivant reste prêt et il reste un lecteur pour la souris.
  for (const i of [0, 1, 2]) { await page.evaluate(i => p.pagePrep(list[i]), i); await page.waitForTimeout(700) }
  const state = await page.evaluate(async () => {
    const n = yt.warmSig.value.length
    p.hoverPrep(list[5])
    await new Promise(r => setTimeout(r, 50))
    return [yt.warmState('video4'), yt.warmState('video5') != null, yt.warmSig.value.length === n + 1]
  })
  assert.deepEqual(state, ['ready', true, true])
})

test('« Aléatoire » : le survol prépare le titre tiré, le clic le lance, le tirage suivant est neuf', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(async () => {
    const { mountAlbum } = await import('/tests/hover-fixture.jsx')
    store.addToLibrary(list.map((t, i) => ({ ...t, album: 'Album', trackNo: i + 1 })))
    mountAlbum()
  })
  const btn = page.locator('.coll-actions .btn', { hasText: 'Aléatoire' })
  await btn.hover()
  const id = await btn.getAttribute('data-prep-id')
  const video = 'video' + id.split(':')[1]
  await page.waitForFunction(v => yt.warmState(v) === 'ready', video)
  await btn.click()
  await page.waitForFunction(id => p.playing.value && p.current.value.id === id, id)
  assert.deepEqual(await page.evaluate(v => [events.filter(x => x === v).length, p.shuffleOn.value, new Set(p.queue.value.map(x => x.id)).size === list.length], video), [1, true, true])
  // Nouveau tirage à chaque lancement : sur 12 essais, le premier titre change.
  assert.equal(await page.evaluate(() => {
    const firsts = new Set()
    for (let i = 0; i < 12; i++) { firsts.add(p.drawFirst(store.libraryTracks.value).id); p.playList(store.libraryTracks.value, 0, { shuffle: true, random: true, now: true }) }
    return firsts.size > 1
  }), true)
})

test('Survols à la suite : aucun « Pub en cours » ne disparaît, le dernier attend un lecteur libre', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(() => {
    const get = YT.Player.prototype.getVideoData
    window.pub = true
    window.extra = [1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ ...list[4], id: 'dz:90' + i, title: 'Survol ' + i, yt: 'survol' + i }))
    YT.Player.prototype.getVideoData = function () { return pub && this.id?.startsWith('survol') ? { video_id: 'coupure' } : get.call(this) }
    p.playList(list.slice(0, 3))
  })
  await page.waitForFunction(() => p.playing.value && yt.warmState('video1') === 'ready')
  for (let i = 0; i < 8; i++) {
    await page.evaluate(i => p.hoverPrep(extra[i], true), i)
    await page.waitForTimeout(150)
    // Tous ceux déjà survolés restent affichés, et aucun n'est relancé.
    assert.deepEqual(await page.evaluate(i => extra.slice(0, i + 1).map(x => p.prepState(x) + ' ' + p.prepQuiet(x)), i), Array(i + 1).fill('loading false'))
    // Cinq survols rapides se préparent tous en même temps (deux lecteurs de secours à partir de 8 Go).
    if (i === 4 && await page.evaluate(() => navigator.deviceMemory >= 8)) assert.deepEqual(await page.evaluate(() => extra.slice(0, 5).map(x => yt.warmState(x.yt))), Array(5).fill('loading'))
  }
  await page.evaluate(() => { window.pub = false })
  await page.waitForFunction(() => yt.warmState('survol8') === 'ready')
  assert.deepEqual(await page.evaluate(() => [...extra.map(x => events.filter(e => e === x.yt).length), yt.warmState('video1')]), [1, 1, 1, 1, 1, 1, 1, 1, 'ready'])
})

test('Espace : pause et lecture partout, sans recliquer le bouton, sans gêner l’écriture ni la touche Tab', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(async () => {
    const f = await import('/tests/ui-fixture.jsx')
    f.mountPlayer(); f.mountOverlays()
    document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;top:0;left:0;z-index:99999"><button id="essai">Essai</button><input id="texte"></div>')
    window.clics = 0
    document.getElementById('essai').onclick = () => clics++
    p.playList(list.slice(0, 2))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  const press = async (playing) => { await page.keyboard.press(' '); await page.waitForFunction(x => p.playing.value === x, playing) }
  await press(false)
  await press(true)
  // Bouton cliqué à la souris, qui garde le focus.
  await page.click('#essai')
  await press(false)
  assert.equal(await page.evaluate(() => clics), 1)
  // Dans une case de texte, Espace écrit.
  await page.click('#texte')
  await page.keyboard.type('a b')
  assert.deepEqual(await page.evaluate(() => [document.getElementById('texte').value, p.playing.value]), ['a b', false])
  // Touche gardée enfoncée : une seule bascule.
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.down(' '); await page.keyboard.down(' '); await page.keyboard.down(' '); await page.keyboard.up(' ')
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => p.playing.value), true)
  // Bouton atteint au clavier : son Espace habituel.
  await page.keyboard.press('Tab')
  await page.evaluate(() => document.getElementById('essai').focus())
  await page.keyboard.press(' ')
  assert.deepEqual(await page.evaluate(() => [clics, p.playing.value]), [2, true])
  // Swipe a sa propre touche.
  await page.evaluate(() => { document.activeElement.blur(); location.hash = '#/swipe' })
  await page.waitForTimeout(100)
  await page.keyboard.press(' ')
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => p.playing.value), true)
})

test('Boum caché : le suivant se charge à volume 0 (jamais en sourdine) dans un lecteur qui a déjà joué', async (t) => {
  const page = await setup(t, true)
  await page.evaluate(() => {
    const P = YT.Player.prototype, load = P.loadVideoById, mute = P.mute, un = P.unMute, vol = P.setVolume
    window.log = []
    P.mute = function () { this.m = true; return mute.call(this) }
    P.unMute = function () { this.m = false; return un.call(this) }
    P.setVolume = function (v) { this.v = v; return vol?.call(this, v) }
    P.loadVideoById = function (o) { (window.all ||= new Set()).add(this); log.push([o.videoId, document.hidden, !!this.m, this.v]); return load.call(this, o) }
    p.setVolume(.5)
    p.playList(list.slice(0, 4))
  })
  await page.waitForFunction(() => p.playing.value && yt.warmState('video1') === 'ready')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    p.next()
  })
  await page.waitForFunction(() => p.current.value.yt === 'video1' && yt.warmState('video2') === 'ready')
  assert.deepEqual(await page.evaluate(() => log.filter(x => x[0] === 'video2')), [['video2', true, false, 0]])
  // Le titre qui joue a retrouvé son vrai volume, il n'est pas resté à 0.
  const heard = () => page.evaluate(() => { const x = [...all].find(x => x.id === 'video1'); return !x.m && x.v > 0 && x.v })
  await page.waitForTimeout(700)
  const v = await heard()
  assert.ok(v > 0)
  // Et le suivant, préparé à volume 0, s'entend aussi quand il prend la main.
  await page.evaluate(() => p.next())
  await page.waitForFunction(v => { const x = [...all].find(x => x.id === 'video2'); return p.current.value.yt === 'video2' && !x.m && x.v === v }, v)
})

test('Survol pendant un chargement : préparé dès que possible, sauf si la souris n’a fait que passer', async (t) => {
  for (const [stays, seen] of [[true], [false, false], [false, true]]) {
    const page = await setup(t, true)
    await page.evaluate(() => {
      const get = YT.Player.prototype.getVideoData
      window.pub = true
      YT.Player.prototype.getVideoData = function () { return pub && this.id === 'video0' ? { video_id: 'coupure' } : get.call(this) }
      p.playList(list.slice(0, 1))
    })
    await page.waitForFunction(() => p.loading.value)
    await page.evaluate(() => p.hoverPrep(list[4]))
    assert.equal(await page.evaluate(() => yt.warmState('video4')), null)
    assert.equal(await page.evaluate(() => p.prepState(list[4])), 'loading')
    if (!stays) await page.evaluate(seen => p.hoverEnd(seen), seen)
    await page.evaluate(() => { window.pub = false })
    await page.waitForFunction(() => p.playing.value && !p.loading.value)
    if (stays || seen) await page.waitForFunction(() => yt.warmState('video4') === 'ready')
    else { await page.waitForTimeout(800); assert.equal(await page.evaluate(() => yt.warmState('video4')), null) }
  }
})

test('Une mise à jour ne recharge jamais Boum pendant l’écoute ni pendant qu’on s’en sert', async (t) => {
  for (const desktop of [true, false]) {
    const page = await setup(t, desktop)
    const n = () => page.evaluate(() => reloads)
    const see = (hidden) => page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
    await page.evaluate(async () => {
      window.reloads = 0
      window.up = await import('/src/lib/update.js')
      p.playing.value = true
      up.updateReady(() => reloads++)
    })
    assert.equal(await n(), 0) // la musique joue
    await see(true)
    assert.equal(await n(), 0)
    await see(false)
    await page.evaluate(() => { p.playing.value = false; dispatchEvent(new Event('pointerdown')); up.updateReady(() => reloads++) })
    assert.equal(await n(), 0) // on se sert de Boum
    await see(true)
    assert.equal(await n(), desktop ? 1 : 0) // téléphone : l'écran verrouillé garde ses commandes
    await see(false)
    assert.equal(await n(), 1) // une seule fois, au retour
  }
})

test('Animation de lancement : une fois par ouverture, passée au toucher, jamais sur un lien ni en animations réduites', async (t) => {
  const open = async (hash = '', opts = {}) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...opts })
    t.after(() => page.close())
    // La page seule : l'app n'a pas besoin d'être chargée pour que l'animation joue et disparaisse.
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      return url.origin === origin && url.pathname === '/' ? route.continue() : route.abort()
    })
    await page.goto(origin + '/' + hash)
    return page
  }
  const shown = (page) => page.evaluate(() => !!document.getElementById('lancement'))
  const [seen, tapped, link, still] = await Promise.all([open(), open(), open('#/recap'), open('', { reducedMotion: 'reduce' })])
  assert.equal(await shown(link), false)
  assert.equal(await shown(still), false)
  assert.equal(await shown(tapped), true)
  await tapped.mouse.click(200, 400)
  assert.equal(await shown(tapped), false)
  await seen.locator('#lancement').waitFor({ state: 'detached', timeout: 3500 })
  await seen.reload()
  assert.equal(await shown(seen), false)
})

test('Bruit au lancement : calé sur l’animation, coupé au toucher, muet si le navigateur refuse, sur iPhone ou sans l’accord', async (t) => {
  const loud = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
  t.after(() => loud.close())
  const open = async (from, { off, late = 0, hash = '', ...opts } = {}) => {
    const page = await from.newPage({ viewport: { width: 390, height: 844 }, ...opts })
    await page.route('**/*', async (route) => {
      const { origin: from, pathname } = new URL(route.request().url())
      if (from !== origin || !['/', '/son-lancement.wav'].includes(pathname)) return route.abort()
      if (late && pathname !== '/') await new Promise((r) => setTimeout(r, late))
      return route.continue().catch(() => {})
    })
    await page.addInitScript((off) => {
      if (off) localStorage.setItem('boum-son-lancement', '0')
      window.sons = []; window.ecarts = []
      const A = window.Audio
      window.Audio = function (src) {
        const a = new A(src), anim = document.getElementById('lancement').getAnimations()[0]
        const start = performance.now() - anim.currentTime
        sons.push(a)
        a.addEventListener('timeupdate', () => { if (!a.paused && !a.seeking && a.currentTime > 0.2 && a.currentTime < 2) ecarts.push((performance.now() - start) / 1000 - a.currentTime) })
        return a
      }
    }, off)
    await page.goto(origin + '/' + hash)
    return page
  }
  // Le navigateur ouvre sa sortie audio une première fois : elle peut arriver après la fin de l'animation, donc sans bruit.
  await (await open(loud)).waitForTimeout(1500)
  // Fichier rapide, puis lent : le son joue là où en est l'animation.
  for (const late of [0, 500]) {
    let gaps = []
    for (let i = 0; i < 4 && !gaps.length; i++) {
      const page = await open(loud, { late })
      await page.waitForTimeout(2600)
      gaps = await page.evaluate(() => sons[0]?.ended ? ecarts : [])
      await page.close()
    }
    assert.ok(gaps.length, 'bruit entendu')
    assert.ok(Math.abs(gaps.at(-1)) < 0.3, 'décalage ' + gaps.map((v) => v.toFixed(2)))
  }
  const [never, tapped, blocked, iphone, off, link] = await Promise.all([open(loud, { late: 1800 }), open(loud), open(browser),
    open(loud, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1' }), open(loud, { off: true }), open(loud, { hash: '#/recap' })])
  await tapped.waitForFunction(() => sons.length, null, { timeout: 3000 })
  await tapped.mouse.click(200, 400)
  await tapped.waitForFunction(() => sons[0].paused, null, { timeout: 1000 })
  await never.waitForTimeout(2600)
  assert.equal(await blocked.evaluate(() => sons.every((s) => s.paused && !s.ended)), true)
  for (const page of [never, iphone, off, link]) assert.equal(await page.evaluate(() => sons.length), 0)
})

test('Le mix se branche pendant la préparation et le titre part de sa toute première note', async (t) => {
  for (const known of [true, false]) { // passe-pubs qui répond, ou script trop ancien pour répondre
    const page = await setup(t, true)
    await page.evaluate(async () => {
      p.setVolume(0.8)
      const { Player } = YT
      window.calls = []
      YT.Player = class extends Player {
        note(x) { calls.push([this.id, x]) }
        seekTo(n) { this.note('seek ' + n); super.seekTo(n) }
        unMute() { this.note('son'); super.unMute() }
        pauseVideo() { this.note('pause'); super.pauseVideo() }
      }
      await yt.openPlayers()
    })
    // Le passe-pubs de chaque lecteur : se présente, puis répond à chaque demande de mix.
    for (const f of page.frames().slice(1)) await f.evaluate((known) => {
      window.mix = []
      addEventListener('message', (e) => {
        if (e.data?.type !== 'gain') return
        mix.push(!!e.data.eq)
        if (known) parent.postMessage({ source: 'boum-pubs', type: 'gain', db: e.data.db, eq: !!e.data.eq, request: e.data.request }, '*')
      })
      parent.postMessage({ source: 'boum-pubs', v: 2, type: 'hello', ver: '1.17' }, '*')
    }, known)
    await page.evaluate(() => p.playNow(list[0]))
    await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
    // Titre préparé au survol : son lecteur a reçu le mix alors qu'il est encore muet, puis il attend à zéro.
    await page.evaluate(() => p.hoverPrep(list[1]))
    await page.waitForFunction(() => yt.warmState('video1') === 'ready' && calls.some(x => x[0] === 'video1' && x[1] === 'pause'))
    const mixes = await Promise.all(page.frames().slice(1).map(f => f.evaluate(() => mix.at(-1))))
    assert.ok(mixes.length >= 4 && mixes.every(Boolean), 'mix reçu par chaque lecteur')
    assert.deepEqual(await page.evaluate(() => calls.filter(x => x[0] === 'video1').map(x => x[1])), ['pause', 'seek 0'])
    // Titre demandé tout de suite : retour à zéro avant le son, jamais après.
    await page.evaluate(() => { calls.length = 0; p.playNow(list[3]) })
    await page.waitForFunction(() => p.current.value?.id === 'dz:3' && yt.ytContent.value && calls.some(x => x[0] === 'video3' && x[1] === 'son'))
    await page.waitForTimeout(500)
    const mine = await page.evaluate(() => calls.filter(x => x[0] === 'video3').map(x => x[1]))
    assert.equal(mine[0], 'seek 0')
    assert.equal(mine.filter(x => /^seek/.test(x)).length, 1)
    assert.ok(!mine.includes('pause'))
  }
})

test('Titre jamais lancé : trouvé dès le survol sur la chaîne de l’artiste, sans recherche YouTube', async (t) => {
  const page = await setup(t, true)
  const calls = []
  const songs = { Jefe1234567: ['Ninho - Jefe (Clip officiel)', 179], Putana12345: ['Ninho - Putana (Clip officiel)', 186], Zipette1234: ['Ninho - Zipette (Clip officiel)', 290], Mamacita123: ['Ninho - Mamacita (Clip officiel)', 180] }
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url()), kind = url.pathname.split('/').pop(), q = url.searchParams
    calls.push(kind)
    if (kind === 'search') return route.fulfill({ json: { items: [] } })
    if (kind === 'playlistItems') return route.fulfill({ json: { items: Object.keys(songs).map(id => ({ snippet: { title: songs[id][0], videoOwnerChannelTitle: 'Ninho', resourceId: { videoId: id } } })) } })
    return route.fulfill({ json: { items: q.get('id').split(',').map(id => ({ id, snippet: { title: songs[id][0], channelTitle: 'Ninho', channelId: 'UCninho' }, status: { embeddable: true }, contentDetails: { duration: 'PT' + songs[id][1] + 'S' } })) } })
  })
  const found = await page.evaluate(async () => {
    store.addToLibrary([{ id: 'dz:80', src: 'deezer', artist: 'Ninho', title: 'Jefe', duration: 185, yt: 'Jefe1234567' }])
    const one = (id, title, duration) => ({ id: 'dz:' + id, src: 'deezer', artist: 'Ninho', title, duration })
    const a = one(81, 'Putana', 184), b = one(82, 'Zipette', 180)
    const both = await Promise.all([yt.quickFind(a), yt.quickFind(b), yt.quickFind(a)])
    return [...both, yt.knownVideo(a), yt.knownVideo(b)]
  })
  // « Zipette » : le clip dure 110 s de plus que le titre, la recherche normale choisira.
  assert.deepEqual(found, ['Putana12345', null, 'Putana12345', 'Putana12345', null])
  assert.ok(!calls.includes('search'))
  assert.equal(calls.filter(x => x === 'playlistItems').length, 1) // une seule lecture de la chaîne pour les deux
  // En vrai : la souris s'arrête 0,4 s sur un titre jamais lancé, il se prépare déjà.
  await page.evaluate(async () => {
    const one = (id, title, yt) => ({ id: 'dz:' + id, src: 'deezer', artist: 'Ninho', album: 'Album', title, duration: 180, trackNo: id, yt })
    store.addToLibrary([one(90, 'Autre', 'Jefe1234567'), one(91, 'Mamacita')])
    const { mountAlbum } = await import('/tests/hover-fixture.jsx')
    mountAlbum()
    const { route } = await import('/src/lib/router.js')
    route.value = { name: 'album', params: ['lib:Ninho|Album'] }
    await yt.openPlayers()
  })
  await page.locator('.trow').nth(1).hover()
  // Avant la seconde qui déclenche une vraie recherche.
  await page.waitForFunction(() => yt.warmState('Mamacita123'), null, { timeout: 900 })
  assert.ok(!calls.includes('search'))
})

test('Boum rechargé derrière une autre fenêtre : les lecteurs s’ouvrent au retour', async (t) => {
  const page = await setup(t, true)
  const see = (hidden) => page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  const n = () => page.evaluate(() => document.querySelectorAll('iframe').length)
  await see(true)
  await page.evaluate(() => yt.openPlayers())
  assert.equal(await n(), 0)
  await see(false)
  await page.waitForFunction(() => document.querySelectorAll('iframe').length >= 4)
})

test('Vidéo bien trop courte : remplacée pendant la préparation et pendant l’écoute, sauf choix à la main', async (t) => {
  const page = await setup(t, true)
  const calls = []
  const videos = { court: ['Titre 1 partie 1', 44], court3: ['Titre 3 partie 1', 44], court5: ['Titre 5', 44], bonne1: ['Boum - Titre 1', 200], bonne3: ['Boum - Titre 3', 200] }
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url()), kind = url.pathname.split('/').pop(), q = url.searchParams
    calls.push(kind + ' ' + (q.get('q') || q.get('id') || ''))
    if (kind === 'search') {
      const n = /Titre (\d)/.exec(q.get('q'))?.[1]
      const ids = { 1: ['court', 'bonne1'], 3: ['court3', 'bonne3'] }[n] || []
      return route.fulfill({ json: { items: ids.map(id => ({ id: { videoId: id }, snippet: { title: videos[id][0], channelTitle: 'Boum', liveBroadcastContent: 'none' } })) } })
    }
    if (kind !== 'videos') return route.fulfill({ json: { items: [] } })
    return route.fulfill({ json: { items: q.get('id').split(',').filter(id => videos[id]).map(id => ({ id, snippet: { title: videos[id][0], channelTitle: 'Boum' }, status: { embeddable: true }, contentDetails: { duration: 'PT' + videos[id][1] + 'S' } })) } })
  })
  await page.evaluate(() => {
    const Player = YT.Player
    YT.Player = class extends Player { getDuration() { return /^court/.test(this.id) ? 44 : 200 } }
    list[1].yt = 'court'; list[3].yt = 'court3'
    p.playList([list[0], list[1], list[2], list[3], list[4]])
  })
  // Le prochain titre est prêt avec la bonne vidéo, sans toucher à celui qui joue.
  await page.waitForFunction(() => yt.warmState('bonne1') === 'ready')
  assert.deepEqual(await page.evaluate(() => [yt.knownVideo(list[1]), active().id, p.playing.value]), ['bonne1', 'video0', true])
  assert.equal(calls.filter(x => x === 'videos court').length, 1) // une seule vérification
  // Titre lancé directement : il ne reste pas muet, et le suivant se prépare derrière.
  await page.evaluate(() => p.playNow(list[3]))
  await page.waitForFunction(() => p.current.value.id === 'dz:3' && active().id === 'bonne3' && p.playing.value && yt.ytContent.value)
  await page.waitForFunction(() => yt.warmState(yt.knownVideo(p.queue.value[p.qi.value + 1])) === 'ready')
  // Une version choisie à la main reste, même courte.
  await page.evaluate(() => { store.addToLibrary([{ ...list[5], yt: 'court5', ytPick: true }]); p.hoverPrep(store.tracks.value['dz:5']) })
  await page.waitForFunction(() => yt.warmState('court5') === 'loading')
  await page.waitForTimeout(900)
  assert.equal(await page.evaluate(() => yt.knownVideo(store.tracks.value['dz:5'])), 'court5')
})

test('Prochain titre : préparé dès la bascule, et cherché de nouveau après un échec', async (t) => {
  const page = await setup(t, true)
  let tries = 0
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const url = new URL(route.request().url()), kind = url.pathname.split('/').pop()
    if (kind === 'search') {
      if (++tries === 1) return route.abort()
      return route.fulfill({ json: { items: [{ id: { videoId: 'trouvee' }, snippet: { title: 'Boum - Titre 3', channelTitle: 'Boum', liveBroadcastContent: 'none' } }] } })
    }
    if (kind !== 'videos') return route.fulfill({ json: { items: [] } })
    return route.fulfill({ json: { items: [{ id: 'trouvee', snippet: { title: 'Boum - Titre 3', channelTitle: 'Boum' }, status: { embeddable: true }, contentDetails: { duration: 'PT200S' } }] } })
  })
  await page.evaluate(() => {
    const later = window.setTimeout
    window.setTimeout = (fn, ms, ...x) => later(fn, ms === 20000 ? 400 : ms, ...x)
    const Player = YT.Player
    // Le nouveau lecteur tarde à confirmer le son : le suivant ne doit pas l'attendre.
    YT.Player = class extends Player { getPlayerState() { return window.lent && this.id === 'video1' ? 3 : super.getPlayerState() } }
    delete list[3].yt
    p.playList(list.slice(0, 4))
  })
  await page.waitForFunction(() => yt.warmState('video1') === 'ready')
  await page.evaluate(() => { window.lent = true; p.next() })
  await page.waitForFunction(() => yt.warmState('video2'), null, { timeout: 1500 })
  assert.equal(await page.evaluate(() => yt.ytContent.value), false)
  await page.evaluate(() => { window.lent = false; active().state(1) }) // YouTube annonce toujours « lecture »
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value && yt.warmState('video2') === 'ready')
  // « Titre 3 » n'a pas de vidéo connue, et la première recherche échoue.
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => yt.warmState('trouvee') === 'ready')
  assert.ok(tries >= 2)
})

test('Gain : +3 devient +5, +5 devient +8, et un passe-pubs d’avant la 1.17 ne reçoit que ce qu’il connaît', async (t) => {
  for (const [old, want] of [['3', 5], ['5', 8], [null, 5]]) {
    const page = await setup(t, true)
    await page.evaluate(old => { localStorage.setItem('boum-eq-profile', 'techno'); localStorage.setItem('boum-mix-boost', '1'); if (old) localStorage.setItem('boum-mix-db', old) }, old)
    await page.reload()
    assert.equal(await page.evaluate(async () => (await import('/src/lib/equalizer.js')).boostDb.value), want)
  }
  const page = await setup(t, true)
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({ contentType: 'text/html', body: embed.replace("const VER = '1.17'", "const VER = '1.16'") }))
  await page.addInitScript(() => { window.gains = []; addEventListener('message', e => { if (e.data?.type === 'gain') gains.push(e.data) }) })
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountMix()
    ;(await import('/src/lib/equalizer.js')).chooseMix('techno', true, 8)
    p.playList(list.slice(0, 1))
  })
  await page.waitForFunction(() => p.playing.value && yt.ytContent.value)
  assert.equal(await page.evaluate(() => yt.ytExtVer.value), '1.16')
  const sent = (await Promise.all(page.frames().slice(1).map(f => f.evaluate(() => window.gains || [])))).flat().filter(g => g.eq)
  assert.ok(sent.length && sent.every(g => g.db === 5))
})

test('Téléphone : après avoir touché un titre, descendre dans la liste n’en allume aucun autre', { skip: engine !== 'chromium' }, async (t) => {
  const page = await setup(t, false, false, { isMobile: true })
  await page.evaluate(async () => {
    document.querySelector('button').remove()
    const more = Array.from({ length: 40 }, (_, i) => ({ ...list[0], id: 'dz:6' + i, title: 'Titre ' + i }))
    await (await import('/tests/ui-fixture.jsx')).mountList(more)
    window.lit = 0
    window.look = setInterval(() => { for (const r of document.querySelectorAll('.trow')) { const c = getComputedStyle(r).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)') lit++ } }, 16)
  })
  await page.waitForSelector('.trow')
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  // Un premier appui : ensuite, Chrome gardait une ligne « survolée » sous la dernière position du doigt.
  await touch('touchStart', 150, 300)
  await page.waitForTimeout(250)
  await touch('touchEnd')
  await page.waitForTimeout(400)
  const chosen = await page.evaluate(() => p.current.value?.id)
  // Le doigt descend un peu de travers, comme en vrai.
  const down = async () => {
    await page.evaluate(() => { lit = 0 })
    await touch('touchStart', 150, 700)
    for (let i = 1; i <= 25; i++) { await touch('touchMove', 150 + i, 700 - i * 18); await page.waitForTimeout(12) }
    await touch('touchEnd')
    await page.waitForTimeout(400)
    return page.evaluate(() => [lit > 0, document.querySelectorAll('.trow.swiping, .trow-sw').length, p.current.value?.id])
  }
  assert.deepEqual(await down(), [false, 0, chosen])
  assert.ok(await page.evaluate(() => document.getElementById('defile').scrollTop) > 150)
  // Le même geste avec l'ancienne règle : la ligne sous le doigt s'allumait.
  await page.addStyleTag({ content: '.trow:hover { background: rgba(255, 255, 255, .05) }' })
  assert.equal((await down())[0], true)
})

test('Mixage sur Android : choisir un mix l’applique aux vidéos, sauf si l’interrupteur a été coupé. iPhone : un bouton le propose.', async (t) => {
  const start = async (iphone) => {
    const page = await setup(t, false, iphone)
    await page.addInitScript(() => { window.gains = []; addEventListener('message', e => { if (e.data?.type === 'gain') gains.push(e.data) }) })
    await page.evaluate(async () => { await (await import('/tests/ui-fixture.jsx')).mountMix(); p.playList(list.slice(0, 1)) })
    await page.waitForFunction(() => p.playing.value && yt.ytContent.value && yt.ytExtVer.value)
    return page
  }
  const sent = async (page) => (await Promise.all(page.frames().slice(1).map(f => f.evaluate(() => window.gains || [])))).flat().filter(g => g.eq)
  const page = await start(false)
  assert.deepEqual([await page.evaluate(() => yt.ytMix.value), (await sent(page)).length], [false, 0])
  await page.getByRole('button', { name: 'Rap' }).click()
  assert.equal(await page.evaluate(() => yt.ytMix.value), true)
  await page.waitForTimeout(100)
  assert.ok((await sent(page)).length > 0)
  // Coupé à la main : un autre mix ne le rallume pas.
  await page.getByRole('checkbox', { name: 'Mixage des vidéos YouTube' }).uncheck()
  await page.getByRole('button', { name: 'Night' }).click()
  assert.equal(await page.evaluate(() => yt.ytMix.value), false)
  await page.getByRole('button', { name: 'Activer sur les vidéos' }).waitFor()
  if (ios) return
  const phone = await start(true)
  await phone.getByRole('button', { name: 'Rap' }).click()
  assert.equal(await phone.evaluate(() => yt.ytMix.value), false)
  await phone.getByRole('button', { name: 'Activer sur les vidéos' }).click()
  assert.equal(await phone.evaluate(() => yt.ytMix.value), true)
})

test('Titre en extrait : second essai quand le réseau lâche, bouton « Réessayer », et la raison affichée', async (t) => {
  const page = await setup(t)
  let mode = 'panne'
  const calls = []
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const search = new URL(route.request().url()).pathname.endsWith('/search')
    if (search) calls.push(mode)
    if (mode === 'panne') { mode = 'ok'; return route.abort() }
    return route.fulfill({ json: { items: mode === 'vide' ? [] : [{ id: search ? { videoId: 'Chanson1234' } : 'Chanson1234', snippet: { title: 'Boum - Tu m’as menti', channelTitle: 'Boum', liveBroadcastContent: 'none' },
      status: { embeddable: true }, contentDetails: { duration: 'PT3M20S' } }] } })
  })
  await page.evaluate(async () => {
    await (await import('/tests/ui-fixture.jsx')).mountPlayer()
    window.toasts = (await import('/src/components/toast.js')).toasts
    p.nowOpen.value = true
    p.playNow({ ...list[0], id: 'dz:800', yt: undefined, title: 'Tu m’as menti' })
  })
  await page.waitForFunction(() => p.playing.value && active()?.id === 'Chanson1234')
  assert.deepEqual([calls, await page.evaluate(() => [previews, p.mode.value])], [['panne', 'ok'], [0, 'yt']])
  // Rien trouvé : extrait, puis la vidéo apparaît et « Réessayer » la lance sans attendre 30 minutes.
  mode = 'vide'
  await page.evaluate(() => p.playNow({ ...list[0], id: 'dz:801', yt: undefined, title: 'Tu m’as menti' }))
  await page.waitForFunction(() => p.mode.value === 'preview' && p.playing.value && p.current.value.id === 'dz:801')
  const again = page.getByRole('button', { name: 'Extrait 30 s · Réessayer' })
  await again.click()
  await page.waitForFunction(() => toasts.value.some(x => x.msg === 'Aucune version complète trouvée'))
  mode = 'ok'
  await page.waitForFunction(() => p.mode.value === 'preview' && p.playing.value)
  await again.click()
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'yt' && yt.ytContent.value)
  assert.equal(await page.evaluate(() => active().id), 'Chanson1234')
})

test('Téléphone : après deux échecs du lecteur, une autre vidéo déjà connue passe avant l’extrait', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => { list[0].ytAlt = 'Alternative'; p.playList(list.slice(0, 1)) })
  for (const n of [1, 2]) {
    await page.waitForFunction((n) => events.length === n && active()?.id === 'video0', n)
    await page.evaluate(() => active().events.onError({ data: 5 }))
  }
  await page.waitForFunction(() => active()?.id === 'Alternative' && p.playing.value && p.mode.value === 'yt')
  assert.deepEqual(await page.evaluate(() => [previews, yt.ytQuota.value.s]), [0, 0])
})

test('Clé de la famille gardée sur l’appareil : un titre nouveau se cherche dès l’ouverture', async (t) => {
  const page = await setup(t)
  const read = () => page.evaluate(async () => (await import('/src/lib/sync.js')).familyKey())
  assert.equal(await read(), '')
  await page.evaluate(() => { localStorage.setItem('boum-member', 'moi'); localStorage.setItem('boum-family-key', 'gardee') })
  await page.reload()
  assert.equal(await read(), 'gardee')
  // Sans adhésion retenue sur cet appareil, la clé n'est pas reprise.
  await page.evaluate(() => localStorage.removeItem('boum-member'))
  await page.reload()
  assert.equal(await read(), '')
})

test('Recherche : « Noooo » retrouve le clip nommé « Nooo »', async (t) => {
  const page = await setup(t)
  await page.route('https://www.googleapis.com/youtube/v3/**', route => {
    const search = new URL(route.request().url()).pathname.endsWith('/search')
    return route.fulfill({ json: { items: [{ id: search ? { videoId: 'Chanson1234' } : 'Chanson1234', snippet: { title: 'TVSLYM - Nooo (CLIP OFFICIEL)', channelTitle: 'TVSLYM' }, status: { embeddable: true }, contentDetails: { duration: 'PT3M21S' } }] } })
  })
  const one = (title) => page.evaluate((title) => yt.findVideo({ id: 'dz:' + title, src: 'deezer', artist: 'TVSLYM', title, duration: 198 }), title)
  assert.deepEqual([await one('Noooo'), await one('Réseaux')], ['Chanson1234', null])
})

test('Téléphone lent : un titre qui démarre après 9 s de chargement n’est ni relancé ni remplacé par l’extrait, une coupure non plus', async (t) => {
  const page = await setup(t)
  await page.clock.install()
  await page.evaluate(() => {
    const play = YT.Player.prototype.playVideo, time = YT.Player.prototype.getCurrentTime
    window.lent = true
    YT.Player.prototype.playVideo = function () { return lent ? this.state(3) : play.call(this) }
    YT.Player.prototype.getCurrentTime = function () { return window.fige || this.st === 3 ? this.t : time.call(this) }
    p.playList(list.slice(0, 1))
  })
  const run = async (ms) => { for (let i = 0; i < ms / 250; i++) await page.clock.runFor(250) }
  await run(9000)
  // « Lecture » annoncée, mais l'horloge ne bouge pas encore : c'est là que Boum relançait tout.
  await page.evaluate(() => { window.fige = true; lent = false; active().state(1) })
  await run(1500)
  assert.deepEqual(await page.evaluate(() => [events, p.mode.value, previews]), [['video0'], 'yt', 0])
  await page.evaluate(() => { fige = false })
  for (let i = 0; i < 20 && !await page.evaluate(() => p.playing.value); i++) await page.clock.runFor(250)
  assert.equal(await page.evaluate(() => p.playing.value && yt.ytContent.value), true)
  // Réseau coupé 10 s en pleine chanson : YouTube reprend tout seul, sans tout recharger.
  await page.evaluate(() => active().state(3))
  await run(10000)
  await page.evaluate(() => active().state(1))
  await run(1000)
  assert.deepEqual(await page.evaluate(() => [events, p.mode.value, previews, p.playing.value]), [['video0'], 'yt', 0, true])
  // Vraiment figé : Boum relance quand même.
  await page.evaluate(() => { active().state(3) })
  await run(17000)
  assert.equal(await page.evaluate(() => events.length), 2)
})

// Faux service de compte : chaque vérification reçoit la réponse choisie par le test, sans aucun réseau.
async function account(t, { member = '', profile = '' } = {}) {
  const page = await setup(t)
  const fake = {
    app: 'export const initializeApp = () => ({})',
    auth: `const a = window.fauth ||= { currentUser: null }
      export const getAuth = () => a, setPersistence = async () => {}, indexedDBLocalPersistence = {}
      export const onAuthStateChanged = (_, cb) => { window.session = (u) => { a.currentUser = u; cb(u) }; session({ uid: 'moi', email: 'moi@example.test' }) }`,
    firestore: `const path = (...p) => p.slice(1).join('/')
      export const getFirestore = () => ({}), doc = path, collection = path, query = (c) => c, where = () => {}, increment = (n) => n
      export const getDoc = async (p) => { asked.push(p); const r = await window.reply; if (r.code) throw Object.assign(new Error(r.code), { code: r.code }); return { exists: () => r.member, data: () => ({ name: 'Moi' }) } }
      export const onSnapshot = (p, cb) => { live.push(p); if (p === 'family/main') cb({ exists: () => true, data: () => ({ admin: 'autre', size: 3, ytKey: 'recue' }) }); return () => {} }, setDoc = async () => {}, updateDoc = async () => {}`
  }
  for (const k in fake) await page.route('**/deps/firebase_' + k + '.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: fake[k] }))
  await page.addInitScript(() => {
    window.asked = []; window.live = []; window.net = false
    Object.defineProperty(navigator, 'onLine', { get: () => net, configurable: true })
  })
  await page.evaluate(({ member, profile }) => {
    if (member) { localStorage.setItem('boum-member', member); localStorage.setItem('boum-family-key', 'gardee') }
    if (profile) localStorage.setItem('boum-profiles', JSON.stringify([{ app: '', uid: 'moi', name: profile }]))
  }, { member, profile })
  await page.reload()
  const open = (code, yes = false) => page.evaluate(async ({ code, yes }) => {
    window.reply = { code, member: yes }
    window.sync = await import('/src/lib/sync.js')
    await sync.initSync()
  }, { code, yes })
  const see = () => page.evaluate(() => [sync.family.value.state, sync.familyKey(), localStorage.getItem('boum-member'), sync.syncState.value])
  const back = () => page.evaluate(() => { window.reply = { member: true }; window.net = true; dispatchEvent(new Event('online')) })
  return { page, open, see, back }
}

test('Sans réseau : un membre garde Boum ouvert, et tout se rebranche au retour', async (t) => {
  for (const code of ['unavailable', 'resource-exhausted']) {
    const { page, open, see, back } = await account(t, { member: 'moi' })
    await open(code)
    await page.waitForFunction(() => sync.syncState.value === 'offline')
    assert.deepEqual(await see(), ['member', 'gardee', 'moi', 'offline'])
    assert.equal(await page.evaluate(() => live.length), 0)
    await back()
    await back() // deux signaux de suite : une seule vérification, une seule écoute de chaque liste
    await page.waitForFunction(() => live.some((x) => x.endsWith('/records')))
    assert.deepEqual(await page.evaluate(() => [live.length, new Set(live).size, asked.filter((x) => x.endsWith('members/moi')).length]), [8, 8, 3])
  }
})

test('Sans réseau : une adhésion effacée à tort par l’ancienne version est retrouvée', async (t) => {
  const { page, open, see } = await account(t, { profile: 'Moi' })
  await open('unavailable')
  await page.waitForFunction(() => sync.syncState.value === 'offline')
  assert.deepEqual((await see()).slice(0, 3), ['member', '', 'moi'])
})

test('Sans réseau : un compte jamais vérifié n’entre pas, puis entre dès que le réseau revient', async (t) => {
  // « autre » : l'adhésion retenue est celle d'un autre compte.
  for (const member of ['', 'autre']) {
    const { page, open, see, back } = await account(t, { member })
    await open('unavailable')
    await page.waitForFunction(() => sync.syncState.value === 'offline')
    assert.deepEqual((await see()).slice(0, 2), ['offline', ''])
    await back()
    await page.waitForFunction(() => sync.isFamilyMember())
  }
})

test('Adhésion refusée par le serveur : Boum se ferme vraiment, même avec un membre retenu', async (t) => {
  for (const code of ['', 'permission-denied']) {
    const { page, open, see } = await account(t, { member: 'moi', profile: 'Moi' })
    await open(code)
    await page.waitForFunction(() => sync.family.value.state === 'none')
    assert.deepEqual((await see()).slice(0, 3), ['none', '', null])
    // Ouvert ensuite sans réseau : toujours dehors.
    await page.reload()
    await open('unavailable')
    await page.waitForFunction(() => sync.syncState.value === 'offline')
    assert.equal((await see())[0], 'offline')
  }
})

test('Déconnexion pendant la vérification : l’ancien compte ne rouvre pas Boum', async (t) => {
  const { page, open, see } = await account(t, { member: 'moi' })
  await page.evaluate(() => { window.net = true })
  await page.evaluate(async () => {
    window.reply = new Promise((ok) => { window.answer = ok })
    window.sync = await import('/src/lib/sync.js')
    await sync.initSync()
    session(null)
    answer({ member: true })
  })
  await page.waitForTimeout(200)
  assert.deepEqual((await see()).slice(0, 3), ['signedout', '', null])
  assert.equal(await page.evaluate(() => live.length), 0)
})

test('Sans réseau : la musique continue avec les titres de l’appareil', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const blob = await (await fetch(preview)).blob()
    for (const i of [0, 2, 4]) await store.saveBlob(list[i].id, blob)
    for (const x of list) store.upsertTrack(x)
    store.settings.value = { ...store.settings.value, autoplay: true }
    window.net = true
    Object.defineProperty(navigator, 'onLine', { get: () => net })
    window.fin = () => { __boum.audio.currentTime = __boum.audio.duration - 0.15 }
    p.playList(list.slice(0, 4))
  })
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'file')
  // Avec réseau : l'ordre de la file ne change pas.
  assert.deepEqual(await page.evaluate(() => __boum.following(3)), [1, 2, 3])
  await page.evaluate(() => { window.net = false; dispatchEvent(new Event('offline')) })
  assert.deepEqual(await page.evaluate(() => [__boum.following(3), p.queue.value.length]), [[2], 4])
  await page.evaluate(() => fin())
  await page.waitForFunction(() => p.current.value.id === list[2].id && p.playing.value)
  // Plus rien de lisible dans la file : les autres titres de l'appareil suivent.
  await page.waitForFunction(() => p.queue.value.length > 4)
  await page.evaluate(() => fin())
  await page.waitForFunction(() => p.current.value.id === list[4].id && p.playing.value && p.mode.value === 'file')
  assert.deepEqual(await page.evaluate(() => [events, p.loading.value]), [[], false])
})

test('Sans réseau et sans titre sur l’appareil : Boum attend toujours le retour du réseau', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => p.playList(list.slice(0, 3)))
  await page.waitForFunction(() => p.playing.value)
  await page.evaluate(() => {
    window.net = false
    Object.defineProperty(navigator, 'onLine', { get: () => net })
    dispatchEvent(new Event('offline'))
  })
  assert.deepEqual(await page.evaluate(() => [__boum.following(2), p.queue.value.length]), [[1, 2], 3])
})

test('Accueil hors connexion : les titres de l’appareil en tête, puis l’accueil normal au retour', async (t) => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const blob = await (await fetch(preview)).blob()
    for (const i of [0, 1]) { store.upsertTrack(list[i]); await store.saveBlob(list[i].id, blob) }
    window.net = false
    Object.defineProperty(navigator, 'onLine', { get: () => net })
    dispatchEvent(new Event('offline'))
    const ui = await import('/tests/ui-fixture.jsx')
    await ui.mountHome()
  })
  const card = page.locator('.home-offline')
  assert.match(await card.textContent(), /2 titres prêts à écouter/)
  await card.getByText('Lire', { exact: true }).click()
  await page.waitForFunction(() => p.playing.value && p.mode.value === 'file' && p.queue.value.length === 2)
  assert.equal(await page.locator('text=Oups').count(), 0)
  await page.route('https://api.deezer.com/**', (route) => {
    const cb = new URL(route.request().url()).searchParams.get('callback')
    return route.fulfill({ contentType: 'text/javascript', body: cb + '({"data":[],"tracks":{"data":[]},"artists":{"data":[]},"albums":{"data":[]},"playlists":{"data":[]}})' })
  })
  await page.evaluate(() => { window.net = true; dispatchEvent(new Event('online')) })
  await page.getByText('Top du moment').waitFor()
  assert.equal(await card.count(), 0)
})
