import { bech32 } from '@scure/base'
import type { Event } from 'nostr-tools'
import { isPublicHost, safeHttpUrl } from './config'
import { getJson } from './http'
import { isHex64 } from './keys'
import { isLightningAddress } from './profiles'

export interface PayInfo {
  callback: string
  minMsat: number
  maxMsat: number
  /** Key that signs the receipts. Without it payments work, but are not counted. */
  nostrPubkey: string | null
  commentAllowed: number
  /** The address as wallets know it (LUD-01), for the zap request. */
  lnurl?: string
}

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)

export function payUrl(address: string): string | null {
  if (!isLightningAddress(address)) return null
  const [name, host] = address.toLowerCase().split('@') as [string, string]
  // Profiles are untrusted and must not make the browser call localhost.
  if (isLocal(host) ? !isLocal(globalThis.location?.host ?? '') : !isPublicHost(host)) return null
  return `${isLocal(host) ? 'http' : 'https'}://${host}/.well-known/lnurlp/${encodeURIComponent(name)}`
}

/** Bech32 allows 90 characters by default, LNURLs are longer. */
const MAX_LNURL = 2000

export const encodeLnurl = (url: string): string =>
  bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(url)), MAX_LNURL)

export function decodeLnurl(text: string): URL | null {
  try {
    const { prefix, words } = bech32.decode(text.toLowerCase() as `${string}1${string}`, MAX_LNURL)
    return prefix === 'lnurl' ? new URL(new TextDecoder().decode(bech32.fromWords(words))) : null
  } catch {
    return null
  }
}

/** Account name an lnurl points to. Untrusted input. */
export function accountOf(lnurl: string): string {
  const name = decodeLnurl(lnurl)?.pathname.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(name).toLowerCase()
  } catch {
    return name
  }
}

export function parsePayInfo(j: Record<string, unknown>, source: string): PayInfo | null {
  const callback = safeHttpUrl(j.callback)
  if (!callback || j.tag !== 'payRequest') return null
  const target = new URL(callback)
  const nearby = isLocal(target.host) && isLocal(new URL(source).host)
  if (!nearby && (target.protocol !== 'https:' || !isPublicHost(target.host))) return null
  const minMsat = Number(j.minSendable)
  const maxMsat = Number(j.maxSendable)
  if (!(minMsat > 0) || !(maxMsat >= minMsat)) return null
  return {
    callback,
    minMsat,
    maxMsat,
    nostrPubkey: j.allowsNostr === true && isHex64(j.nostrPubkey) ? j.nostrPubkey : null,
    commentAllowed: Number(j.commentAllowed) || 0,
  }
}

/** HTTP calls to the wallet provider. The demo replaces them. */
export interface LnurlApi {
  info(address: string): Promise<PayInfo | null>
  invoice(info: PayInfo, msat: number, request: Event | null, comment: string): Promise<string>
}

export const webLnurl: LnurlApi = {
  async info(address) {
    const url = payUrl(address)
    const info = url ? parsePayInfo(await getJson(url), url) : null
    return info && { ...info, lnurl: encodeLnurl(url!) }
  },
  async invoice(info, msat, request, comment) {
    const url = new URL(info.callback)
    url.searchParams.set('amount', String(msat))
    if (request) {
      url.searchParams.set('nostr', JSON.stringify(request))
      if (info.lnurl) url.searchParams.set('lnurl', info.lnurl)
    } else if (comment && info.commentAllowed) url.searchParams.set('comment', comment.slice(0, info.commentAllowed))
    const j = await getJson(url.href)
    if (typeof j.pr !== 'string') throw new Error('invoice')
    return j.pr
  },
}

let api: LnurlApi = webLnurl
const infoCache = new Map<string, Promise<PayInfo | null>>()
export function useLnurl(next: LnurlApi): void {
  api = next
  infoCache.clear()
}

export const isDemoWallet = (): boolean => api !== webLnurl
/** True if the provider was already contacted, so another request reveals nothing new. */
export const knowsAddress = (address: string): boolean => infoCache.has(address)
export const requestInvoice: LnurlApi['invoice'] = (...request) => api.invoice(...request)

export function payInfo(address: string): Promise<PayInfo | null> {
  let hit = infoCache.get(address)
  if (!hit) {
    // Failures are not cached. A new wallet may take a moment to answer.
    hit = api
      .info(address)
      .catch(() => null)
      .then((info) => {
        if (!info) infoCache.delete(address)
        return info
      })
    infoCache.set(address, hit)
  }
  return hit
}

/** Amount of a mainnet BOLT-11 invoice in millisats, or null when it has none. */
export function invoiceMsat(pr: string): number | null {
  const m = /^lnbc(\d+)([munp]?)1[02-9ac-hj-np-z]+$/.exec(pr.toLowerCase())
  if (!m) return null
  const n = Number(m[1])
  const perUnit = { '': 1e11, m: 1e8, u: 1e5, n: 100, p: 0.1 }[m[2] as '' | 'm' | 'u' | 'n' | 'p']
  const msat = n * perUnit
  return Number.isSafeInteger(Math.round(msat)) && msat > 0 ? Math.round(msat) : null
}
