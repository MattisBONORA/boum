// Construit public/boum-extension.zip à partir du dossier extension/ (sans dépendance).
// Lancé avant chaque build : l'archive proposée dans Réglages est toujours à jour.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateRawSync } from 'node:zlib'

const dir = new URL('../extension/', import.meta.url)
const files = readdirSync(dir).filter((f) => !f.startsWith('.')).sort()
const locals = []
const centrals = []
let offset = 0
for (const name of files) {
  const data = readFileSync(new URL(name, dir))
  const comp = deflateRawSync(data)
  const nm = Buffer.from('boum-extension/' + name)
  const crc = crc32(data)
  const head = Buffer.alloc(30)
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8)
  head.writeUInt32LE(0, 10); head.writeUInt32LE(crc, 14); head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22)
  head.writeUInt16LE(nm.length, 26); head.writeUInt16LE(0, 28)
  locals.push(head, nm, comp)
  const c = Buffer.alloc(46)
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10)
  c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24)
  c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42)
  centrals.push(c, nm)
  offset += 30 + nm.length + comp.length
}
const cd = Buffer.concat(centrals)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
writeFileSync(new URL('../public/boum-extension.zip', import.meta.url), Buffer.concat([...locals, cd, end]))
console.log('boum-extension.zip :', files.length, 'fichiers')

// Safari (Userscripts) et Firefox Android (Tampermonkey) exécutent le même
// script dans les iframes. Ne pas ajouter @noframes.
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir)))
const script = manifest.content_scripts[0]
const header = [
  '// ==UserScript==',
  '// @name         ' + manifest.name,
  '// @namespace    https://mattisbonora.github.io/boum/',
  '// @version      ' + manifest.version,
  ...process.env.BOUM_PREVIEW_ORIGIN ? [] : [
    '// @updateURL    https://mattisbonora.github.io/boum/test/boum.user.js',
    '// @downloadURL  https://mattisbonora.github.io/boum/test/boum.user.js'
  ],
  '// @description  ' + manifest.description,
  ...script.matches.map((pattern) => '// @match        ' + pattern),
  '// @run-at       document-start',
  '// @inject-into  content',
  '// @grant        none',
  '// ==/UserScript==',
  ''
].join('\n')
// Une prévisualisation privée peut autoriser son origine HTTPS exacte.
// L'archive Chrome et le déploiement normal conservent leurs origines habituelles.
let source = readFileSync(new URL(script.js[0], dir), 'utf8')
if (process.env.BOUM_PREVIEW_ORIGIN) {
  const url = new URL(process.env.BOUM_PREVIEW_ORIGIN)
  if (url.protocol !== 'https:') throw new Error('La prévisualisation doit utiliser HTTPS')
  source = source.replace('const BOUM = [', () => 'const BOUM = [' + JSON.stringify(url.origin) + ', ')
}
// YouTube refuse le code ajouté dans sa page (Trusted Types) : avec « page » seul, le script pouvait
// ne jamais démarrer sur iPhone, et la pub durait en entier. On essaie d'abord dans la page, comme
// avant (la piste audio directe en a besoin), sinon le script tourne dans l'espace de l'extension :
// c'est là que tourne déjà l'extension Chrome. Le repère data-boum-pubs évite un double lancement.
const wrapped = [
  ';(() => {',
  'const passePubs = function () {',
  source.trim(),
  '}',
  "const started = () => !!document.documentElement?.hasAttribute('data-boum-pubs')",
  'try {',
  "  const tag = document.createElement('script')",
  "  tag.textContent = '(' + passePubs + ')()'",
  "  const box = document.createElement('div')",
  "  box.style.display = 'none'",
  "  box.attachShadow({ mode: 'closed' }).append(tag)",
  '  ;(document.body ?? document.head ?? document.documentElement).append(box)',
  '  box.remove()',
  '} catch {}',
  'if (!started()) passePubs()',
  '})()',
  ''
].join('\n')
writeFileSync(new URL('../public/boum.user.js', import.meta.url), header + wrapped)
writeFileSync(new URL('../public/boum-' + manifest.version + '.user.js', import.meta.url), header + wrapped)
