import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanQuery, rankTracks, pickTop, unique, cover, typos, matches } from '../src/lib/search-rank.js'

const t = (id, title, artist, rank, x = {}) => ({ id, title, artist, artistId: 'a:' + artist, rank: rank * 1000, ...x })
const names = (l) => l.map((x) => x.title + ' – ' + x.artist)

test('Phrase : garder ce qui compte, sans abîmer un vrai titre', () => {
  assert.equal(cleanQuery('la chanson de Gims avec Le Crime'), 'gims le crime')
  assert.equal(cleanQuery('Ninho Jefe clip officiel'), 'ninho jefe')
  assert.equal(cleanQuery('mets-moi la musique de Damso'), 'damso')
  assert.equal(cleanQuery('paroles la vie en rose'), 'la vie en rose')
  assert.equal(cleanQuery('Gims feat. Niska'), 'gims niska')
  for (const q of ['corsaire', 'le crime', 'Sous le vent', 'clip', 'paroles', 'Jul']) assert.equal(cleanQuery(q), null, q)
})

test('Fautes, mots collés, mot en cours de frappe et ordre libre', () => {
  assert.equal(typos('crime', 'crmie'), 1)
  assert.equal(typos('jul', 'gims'), 3)
  assert.equal(cover('corsaire le crime', 'Corsaire Le Crime'), 1)
  assert.ok(cover('aya nakamoura', 'Aya Nakamura') > 0.85)
  assert.ok(cover('redflag', 'Red Flag Le Crime') > 0.9)
  assert.ok(cover('le crime cors', 'Corsaire Le Crime') > 0.9)
  assert.ok(cover('coeur brise', 'Cœur brisé') === 1)
  assert.ok(matches('crime corsaire', 'Corsaire Le Crime Casus Belli'))
  assert.ok(!matches('damso macarena', 'Damso Signaler'))
})

test('Un titre une seule fois : celui de la bibliothèque, sinon le plus écouté ; les autres versions restent', () => {
  const list = [t(1, 'Blinding Lights', 'The Weeknd', 500), t(2, 'Blinding Lights', 'The Weeknd', 985), t(3, 'Blinding Lights', 'The Weeknd', 300, { version: '(Live)' }), t(4, 'Blinding Lights (feat. X)', 'The Weeknd', 200)]
  assert.deepEqual(unique(list).map((x) => x.id), [2, 3])
  assert.deepEqual(unique(list, new Set([1])).map((x) => x.id), [1, 3])
})

test('Classement : le bon titre d’abord, l’artiste écouté passe devant, sinon l’ordre de Deezer', () => {
  const danse = [t(1, 'Alor On Danse', 'Inconnu', 90), t(2, 'Alors on danse', 'Stromae', 952), t(3, 'Alors on danse (Karaoké)', 'Studio', 600)]
  assert.equal(rankTracks(danse, ['alor on danse'])[0].id, 2)
  const jumeaux = [t(1, 'Corsaire', 'Kevni', 345), t(2, 'Corsaire', 'Le Crime', 330)]
  assert.equal(rankTracks(jumeaux, ['corsaire'])[0].id, 1)
  assert.equal(rankTracks(jumeaux, ['corsaire'], { artists: new Set(['a:Le Crime']) })[0].id, 2)
  assert.equal(rankTracks(jumeaux, ['le crime corsaire'])[0].id, 2)
  // Aucun mot en commun : Deezer connaît le lien, ne rien déranger.
  assert.deepEqual(names(rankTracks([t(1, 'My Heart Will Go On', 'Céline Dion', 680), t(2, 'Rose', 'James Horner', 990)], ['titanic'])), ['My Heart Will Go On – Céline Dion', 'Rose – James Horner'])
})

test('Meilleur résultat : grand artiste mal écrit, jamais un inconnu à la place d’un tube', () => {
  const a = (name, fans) => ({ id: name, name, fans })
  const top = (artists, tracks, ...asks) => { const r = pickTop(artists, tracks, asks); return r && r.kind + ' ' + (r.item.name || r.item.title) }
  assert.equal(top([a('Alors on Danse', 2826)], [t(1, 'Alors on danse', 'Stromae', 952)], 'alors on danse'), 'track Alors on danse')
  assert.equal(top([a('Aya Nakamuya', 36), a('Aya Nakamura', 2844540)], [t(1, 'Tchiki', 'Aya Nakamura', 991)], 'aya nakamoura'), 'artist Aya Nakamura')
  assert.equal(top([a('Le Crime', 165155)], [t(1, 'Red Flag', 'Le Crime', 987)], 'le crime'), 'artist Le Crime')
  assert.equal(top([a('Dalida', 900000)], [t(1, 'Paroles… paroles…', 'Dalida', 700)], 'paroles paroles dalida', 'paroles dalida'), 'track Paroles… paroles…')
  assert.equal(pickTop([], [], ['zzz']), null)
})
