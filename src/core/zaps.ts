import { type Event, type EventTemplate, nip57 } from 'nostr-tools'
import { config } from './config'
import { type Signer, signer } from './identity'
import { accountOf, invoiceMsat, isDemoWallet, knowsAddress, payInfo, requestInvoice } from './lnurl'
import { net } from './net'
import { guardPublic, now, publicText, type ZapTarget } from './pins'
import { freshProfile, profile } from './profiles'
import { settings } from './store'
import { clean } from './text'

export interface Share {
  pubkey: string
  relay: string
  sats: number
}

/**
 * Whole sats only. The remainder goes to the recipient, and so does every share
 * below one sat.
 */
export function planShares(total: number, targets: ZapTarget[], thanked: string): Share[] {
  const sum = targets.reduce((s, t) => s + t.weight, 0)
  const main = targets.find((t) => t.pubkey === thanked) ?? targets.reduce((a, b) => (b.weight > a.weight ? b : a))
  const rest = targets
    .filter((t) => t !== main)
    .map((t) => ({ pubkey: t.pubkey, relay: t.relay, sats: Math.floor((total * t.weight) / sum + 1e-9) }))
    .filter((s) => s.sats >= 1)
  const mainSats = total - rest.reduce((s, r) => s + r.sats, 0)
  return [{ pubkey: main.pubkey, relay: main.relay, sats: mainSats }, ...rest]
}

/** Zero until the user has explicitly agreed to donate. */
export const supportPercent = (): number => (config.supportPubkey ? (settings().supportPercent ?? 0) : 0)

/** Zap split for a new note or reply by `author`. */
export function ownSplit(author: string): ZapTarget[] {
  const relay = net().relays()[0] ?? ''
  const house = config.supportPubkey
  // Other apps pay the address in the profile, so a split without one would fail there.
  const payable = !!house && house !== author && (!config.supportAddress || !!profile(house)?.lud16)
  const given = payable ? supportPercent() : 0
  const own = { pubkey: author, relay, weight: 100 - given }
  return given > 0 ? [own, { pubkey: house!, relay, weight: given }] : [own]
}

/**
 * The payer decides about the donation: "no" removes it from the split, "yes"
 * adds it. Without an answer the split stays as the author set it.
 */
export function payableTargets(targets: ZapTarget[], thanked: string): ZapTarget[] {
  const choice = settings().supportPercent
  const house = config.supportPubkey
  if (!house || thanked === house || choice === null) return targets
  const others = targets.filter((t) => t.pubkey !== house)
  if (choice === 0) return others.length ? others : targets
  if (others.length !== targets.length || !others.length) return targets
  const sum = others.reduce((s, t) => s + t.weight, 0)
  return [...others, { pubkey: house, relay: net().relays()[0] ?? '', weight: (sum * choice) / (100 - choice) }]
}

export interface Bill {
  share: Share
  invoice: string
  requestId: string | null
  counted: boolean
}

export type ZapProblem = 'no-address' | 'unreachable' | 'too-small' | 'too-large' | 'bad-invoice'
export class ZapError extends Error {
  constructor(
    readonly problem: ZapProblem,
    readonly limitSats = 0,
  ) {
    super(problem)
  }
}

export function buildZapRequest(
  share: Share,
  note: Event | null,
  comment: string,
  relays: string[],
  lnurl = '',
): EventTemplate {
  guardPublic(comment)
  const tags = [
    ['relays', ...relays.slice(0, 6)],
    ['amount', String(share.sats * 1000)],
    ['p', share.pubkey],
  ]
  if (lnurl) tags.push(['lnurl', lnurl])
  if (note) tags.push(['e', note.id], ['k', String(note.kind)])
  return { kind: 9734, created_at: now(), tags, content: comment.slice(0, 280) }
}

async function makeBill(s: Signer, share: Share, note: Event | null, comment: string, address = ''): Promise<Bill> {
  // The address may have changed since the profile was cached.
  const lud16 = address || (await freshProfile(share.pubkey, share.relay))?.lud16
  if (!lud16) throw new ZapError('no-address')
  const info = await payInfo(lud16)
  if (!info) throw new ZapError('unreachable')
  const msat = share.sats * 1000
  if (msat < info.minMsat) throw new ZapError('too-small', Math.ceil(info.minMsat / 1000))
  if (msat > info.maxMsat) throw new ZapError('too-large', Math.floor(info.maxMsat / 1000))
  const request = info.nostrPubkey
    ? await s.sign(buildZapRequest(share, note, comment, net().relays(), info.lnurl))
    : null
  let invoice: string
  try {
    invoice = await requestInvoice(info, msat, request, comment)
  } catch {
    throw new ZapError('unreachable')
  }
  // The amount in the invoice comes from the server, so check it before paying.
  if (invoiceMsat(invoice) !== msat) throw new ZapError('bad-invoice')
  return { share, invoice, requestId: request?.id ?? null, counted: !!request }
}

/**
 * Fetches an invoice per share. If a side share fails, its sats go to the
 * recipient. Only a problem with the recipient aborts the zap.
 */
export async function prepareZap(
  s: Signer,
  total: number,
  targets: ZapTarget[],
  thanked: string,
  note: Event | null,
  comment: string,
): Promise<Bill[]> {
  const [main, ...rest] = planShares(total, targets, thanked) as [Share, ...Share[]]
  const side: Bill[] = []
  let mainSats = main.sats
  for (const share of rest) {
    try {
      side.push(await makeBill(s, share, note, '', share.pubkey === config.supportPubkey ? config.supportAddress : ''))
    } catch {
      mainSats += share.sats
    }
  }
  return [await makeBill(s, { ...main, sats: mainSats }, note, comment), ...side]
}

export interface Zap {
  id: string
  noteId: string
  from: string
  to: string
  sats: number
  comment: string
  createdAt: number
  /** Identifies the payment. Some wallets publish more than one receipt for it. */
  invoice: string
  /** Address from the zap request, if there is one. */
  lnurl: string
  provider: string
}

export function parseReceipt(e: Event): Zap | null {
  if (e.kind !== 9735) return null
  const get = (n: string) => e.tags.find((t) => t[0] === n)?.[1]
  const description = get('description') ?? ''
  if (nip57.validateZapRequest(description)) return null
  const request = JSON.parse(description) as Event
  if (request.kind !== 9734) return null
  const inner = (n: string) => request.tags.find((t) => t[0] === n)?.[1]
  const invoice = (get('bolt11') ?? '').toLowerCase()
  const msat = invoiceMsat(invoice)
  const to = inner('p')
  const noteId = inner('e') ?? ''
  if (!msat || !to || get('p') !== to || (get('e') ?? '') !== noteId) return null
  const asked = inner('amount')
  if (asked !== undefined && Number(asked) !== msat) return null
  return {
    id: e.id,
    noteId,
    from: request.pubkey,
    to,
    sats: Math.floor(msat / 1000),
    comment: publicText(clean(request.content.slice(0, 280))),
    createdAt: e.created_at,
    invoice,
    lnurl: inner('lnurl') ?? '',
    provider: e.pubkey,
  }
}

/**
 * Checking a receipt means calling the recipient's wallet provider. If that is
 * the recipient's own server, a forged receipt would reveal the IP address of
 * every reader to them. Hence automatic checks for well-known providers only.
 */
export async function mayCheck(zap: Zap): Promise<boolean> {
  if (isDemoWallet() || zap.to === signer()?.pubkey) return true
  const lud16 = (profile(zap.to) ?? (await freshProfile(zap.to, '', true)))?.lud16
  return !lud16 || knowsAddress(lud16) || config.walletHosts.includes(lud16.split('@')[1] ?? '')
}

/**
 * Anyone can publish a receipt. It counts only if it is signed by the key the
 * recipient's wallet provider announces (NIP-57, appendix F).
 */
export async function isGenuine(zap: Zap): Promise<boolean> {
  // All accounts at a provider share its key. If the request names another account,
  // the sender has paid themselves.
  const meant = accountOf(zap.lnurl)
  const matches = async (lud16 = '') =>
    !!lud16 && (!meant || meant === lud16.split('@')[0]) && (await payInfo(lud16))?.nostrPubkey === zap.provider
  const before = profile(zap.to)?.lud16
  if (await matches(before)) return true
  // The address may be new or changed since we last looked.
  const latest = (await freshProfile(zap.to, '', true))?.lud16
  return latest !== before && matches(latest)
}
