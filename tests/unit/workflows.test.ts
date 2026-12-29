import './helpers'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

test('GitHub workflows: every action is pinned and runs on a Node version GitHub still offers', () => {
  // GitHub removed Node 20 from its runners in September 2026. These are the first majors on Node 24.
  const oldest: Record<string, number> = {
    'actions/checkout': 5,
    'actions/setup-node': 5,
    'actions/upload-pages-artifact': 5,
    'actions/deploy-pages': 5,
  }
  for (const file of readdirSync('.github/workflows')) {
    const text = readFileSync(`.github/workflows/${file}`, 'utf8')
    for (const [, name, ref, major] of text.matchAll(/uses: ([\w/-]+)@(\S+)(?: # v(\d+))?/g)) {
      assert.match(ref!, /^[0-9a-f]{40}$/, `${file}: ${name} is not pinned to a commit`)
      assert.ok(Number(major) >= (oldest[name!] ?? 1), `${file}: ${name} v${major} no longer runs`)
    }
  }
})
