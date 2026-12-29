import './helpers'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  boardTag,
  labelFromSlug,
  placeBySlug,
  searchPlaces,
  slugFromTag,
  slugify,
  usePlaces,
} from '../../src/core/boards'
import { decodeGeohash, distanceKm, encodeGeohash, geohashLadder, neighbourhood } from '../../src/core/geo'

test('Tags: umlauts, spaces and the way there and back', () => {
  assert.equal(slugify('  Größer Straße/Süd! '), 'groesser-strasse-sued')
  assert.equal(slugify('Café Ça'), 'cafe-ca')
  assert.equal(slugify('🎉'), '')
  assert.equal(boardTag('erbach-he'), 'pinwall_erbach_he')
  assert.equal(slugFromTag('pinwall_erbach_he'), 'erbach-he')
  assert.equal(slugFromTag('pinwall'), null)
  assert.equal(slugFromTag('pinwall_<b>'), null)
})

test('Places: the two Erbachs are separate boards', () => {
  usePlaces(JSON.parse(readFileSync('public/places.json', 'utf8')))
  const slugs = searchPlaces('erbach').map((p) => p.slug)
  assert.ok(slugs.includes('erbach-he') && slugs.includes('erbach-bw'))
  assert.equal(labelFromSlug('erbach-he'), 'Erbach (Hessen)')
  assert.equal(searchPlaces('verden')[0]!.slug, 'verden')
  assert.equal(searchPlaces('münchen')[0]!.name, 'München')
  assert.ok(searchPlaces('loffenau').length)
  assert.deepEqual(searchPlaces('x'), [])
  assert.equal(labelFromSlug('mein-verein'), 'Mein Verein')
  const file = JSON.parse(readFileSync('public/places.json', 'utf8')) as { rows: string[][] }
  const all = file.rows.map((r) => r[5]!)
  assert.equal(new Set(all).size, all.length, 'every tag is unique')
  assert.ok(
    all.every((s) => slugify(s) === s),
    'every tag survives slugify',
  )
})

test('Geohash: known values, neighbours, distance', () => {
  assert.equal(encodeGeohash({ lat: 57.64911, lon: 10.40744 }, 11), 'u4pruydqqvj')
  const c = decodeGeohash('u4pruydqqvj')!
  assert.ok(Math.abs(c.lat - 57.64911) < 1e-4 && Math.abs(c.lon - 10.40744) < 1e-4)
  assert.equal(neighbourhood('u0y1').length, 9)
  assert.ok(neighbourhood('8000').every((g) => g.length === 4))
  assert.equal(decodeGeohash('abc!'), null)
  const verden = placeBySlug('verden')!
  const bremen = placeBySlug('bremen')!
  const km = distanceKm(verden, bremen)
  assert.ok(km > 25 && km < 45, `Verden–Bremen ${km}`)
  assert.deepEqual(geohashLadder('u0y1abcd'), ['u0y', 'u0y1', 'u0y1a'])
  assert.deepEqual(geohashLadder(''), [])
})
