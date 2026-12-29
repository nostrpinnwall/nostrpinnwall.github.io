import './helpers'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Event } from 'nostr-tools'
import { APPROVED, LABEL_SPACE, Moderation, needed } from '../../src/core/moderation'

test('Moderation: how many reports it takes', () => {
  assert.deepEqual(
    [3, 40, 80, 5000].map((n) => needed(n, false, 10)),
    [3, 4, 8, 10],
  )
  assert.deepEqual(
    [3, 40, 5000].map((n) => needed(n, true, 10)),
    [2, 4, 5],
    'less for unlawful content',
  )
})

test('Moderation: people decide, strangers count half, moderators have the last word', () => {
  const hex = (n: number) => n.toString(16).padStart(64, '0')
  const people = new Set([1, 2, 3, 4, 5].map(hex))
  const note = hex(100)
  const authors = new Map([[note, hex(1)]])
  const mod = hex(9)
  const event = (who: number, kind: number, tags: string[][], at = 1) =>
    ({ kind, pubkey: hex(who), tags, created_at: at }) as Event
  const report = (who: number, reason: string, at?: number) => event(who, 1984, [['e', note, reason]], at)
  const after = (...events: Event[]) => {
    const m = new Moderation((k) => k === mod)
    events.forEach((e) => m.take(e))
    return m.judge({ people, authors }).get(note)?.hiddenBy ?? null
  }
  assert.equal(after(report(2, 'spam'), report(3, 'spam')), null, 'two are not enough')
  assert.equal(after(report(2, 'spam'), report(3, 'spam'), report(4, 'spam')), 'reports')
  assert.equal(after(report(2, 'illegal'), report(3, 'illegal')), 'reports', 'two are enough for unlawful content')
  assert.equal(after(report(2, 'illegal'), report(2, 'illegal'), report(2, 'nudity')), null, 'one person counts once')
  assert.equal(after(report(1, 'illegal'), report(2, 'illegal')), null, 'authors do not count')
  assert.equal(after(report(50, 'illegal'), report(51, 'illegal'), report(52, 'illegal')), null, 'three strangers')
  assert.equal(after(...[50, 51, 52, 53].map((n) => report(n, 'illegal'))), 'reports', 'four strangers')
  assert.equal(after(report(9, 'spam')), 'moderator')
  const approve = (who: number, at: number) =>
    event(
      who,
      1985,
      [
        ['L', LABEL_SPACE],
        ['l', APPROVED, LABEL_SPACE],
        ['e', note],
      ],
      at,
    )
  assert.equal(after(report(9, 'spam'), approve(9, 2)), null, 'moderators can change their mind')
  assert.equal(after(approve(9, 1), report(2, 'illegal'), report(3, 'illegal'), report(4, 'illegal')), null)
  assert.equal(after(report(2, 'illegal'), report(3, 'illegal'), approve(2, 5)), 'reports', 'only moderators approve')
})
