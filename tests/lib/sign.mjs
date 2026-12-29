import { randomBytes, webcrypto } from 'node:crypto'

globalThis.crypto ??= webcrypto

import { cpus } from 'node:os'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js'
import { getEventHash, verifyEvent } from 'nostr-tools'

const { Point } = secp256k1
const N = Point.Fn.ORDER
const { taggedHash } = schnorr.utils
const toNumber = (bytes) => BigInt(`0x${bytesToHex(bytes)}`)
const toBytes = (n) => hexToBytes(n.toString(16).padStart(64, '0'))

/** A multiple of the base point with an even y, as BIP-340 wants it. */
function evenPoint(scalar) {
  const { x, y } = Point.BASE.multiply(scalar).toAffine()
  return { x: toBytes(x), scalar: y % 2n === 0n ? scalar : N - scalar }
}

let checked = false

/**
 * Signs an event like finalizeEvent, several times faster: the library verifies
 * every signature it makes, which takes most of the time. Attacks need thousands,
 * and the app under test verifies them anyway. The first one is checked here.
 */
export function sign(template, secret) {
  const own = evenPoint(toNumber(secret))
  const event = { ...template, tags: template.tags ?? [], pubkey: bytesToHex(own.x) }
  event.id = getEventHash(event)
  const message = hexToBytes(event.id)
  const nonce = evenPoint(
    (toNumber(taggedHash('BIP0340/nonce', concatBytes(randomBytes(32), own.x, message))) % (N - 1n)) + 1n,
  )
  const challenge = toNumber(taggedHash('BIP0340/challenge', concatBytes(nonce.x, own.x, message))) % N
  event.sig = bytesToHex(concatBytes(nonce.x, toBytes((nonce.scalar + challenge * own.scalar) % N)))
  if (!checked && !verifyEvent({ ...event })) throw new Error('signing is broken')
  checked = true
  return event
}

if (!isMainThread) parentPort.postMessage(workerData.map(([template, key]) => sign(template, key)))

/** Takes [event, key] pairs, uses several processor cores and keeps the order. */
export async function signAll(jobs) {
  const n = Math.max(1, Math.min(4, cpus().length - 2))
  const size = Math.ceil(jobs.length / n)
  const run = (part) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: part })
      worker.once('message', resolve)
      worker.once('error', reject)
    })
  return (await Promise.all(Array.from({ length: n }, (_, i) => run(jobs.slice(i * size, (i + 1) * size))))).flat()
}
