import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'

// Une seule entrée en trop, et Boum ne s'ouvre plus du tout sans réseau.
test('Cache de l’app : aucun doublon, et la page principale peut se mettre à jour', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'boum-cache-'))
  t.after(() => rmSync(outDir, { recursive: true, force: true }))
  await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
  const sw = readFileSync(join(outDir, 'sw.js'), 'utf8')
  const list = [...sw.matchAll(/\{url:"([^"]+)",revision:(null|"\w+")\}/g)].map(([, url, rev]) => ({ url, rev }))
  assert.ok(list.length > 40)
  assert.equal(new Set(list.map((x) => x.url)).size, list.length)
  assert.notEqual(list.find((x) => x.url === 'index.html').rev, 'null')
  assert.deepEqual(list.filter((x) => x.rev === 'null' && !/-[\w-]{8}\.(js|css|woff2)$/.test(x.url)), [])
  assert.ok(!list.some((x) => /\.user\.js|\.zip/.test(x.url)))
})
