import { finalizeEvent, getPublicKey, nip04, nip44 } from 'nostr-tools'
import { isRelayUrl } from './config'
import { hexToBytes, isHex64 } from './keys'
import { net } from './net'
import { now } from './pins'
import { settings } from './store'

/** Inside a third-party page Pinwall never keeps a wallet connection or a pasted key. */
export const isFramed = (() => {
  try {
    return globalThis.self !== globalThis.top
  } catch {
    return true
  }
})()

export interface NwcLink {
  wallet: string
  relays: string[]
  secret: string
}

export function parseNwc(uri: string): NwcLink | null {
  const m = /^nostr\+?walletconnect:(?:\/\/)?([0-9a-f]{64})\/?\?(.+)$/i.exec(uri.trim())
  if (!m) return null
  const query = new URLSearchParams(m[2])
  const relays = query.getAll('relay').filter(isRelayUrl)
  const secret = (query.get('secret') ?? '').toLowerCase()
  return relays.length && isHex64(secret) ? { wallet: m[1]!.toLowerCase(), relays, secret } : null
}

interface NwcReply {
  result?: { preimage?: string; alias?: string; balance?: number }
  error?: { code?: string; message?: string } | null
}

export class WalletError extends Error {
  /** `unknown` = no answer: the payment may still go through. */
  constructor(readonly code: string) {
    super(code)
  }
}

const nip44Wallets = new Map<string, boolean>()

/** Older wallets only understand NIP-04. The answer is cached per wallet. */
async function supportsNip44(link: NwcLink): Promise<boolean> {
  const known = nip44Wallets.get(link.wallet)
  if (known !== undefined) return known
  const { events } = await net().query([{ kinds: [13194], authors: [link.wallet] }], 4000, link.relays)
  const modern = events.some((e) => e.tags.some((t) => t[0] === 'encryption' && (t[1] ?? '').includes('nip44_v2')))
  // No events may just mean a slow relay, so ask again next time.
  if (events.length) nip44Wallets.set(link.wallet, modern)
  return modern
}

export async function nwcCall(link: NwcLink, method: string, params: object, timeout = 45000): Promise<NwcReply> {
  const key = hexToBytes(link.secret)
  const me = getPublicKey(key)
  const modern = await supportsNip44(link)
  const shared = nip44.getConversationKey(key, link.wallet)
  const seal = (text: string) => (modern ? nip44.encrypt(text, shared) : nip04.encrypt(key, link.wallet, text))
  const open = (text: string) =>
    text.includes('?iv=') ? nip04.decrypt(key, link.wallet, text) : nip44.decrypt(text, shared)

  const request = finalizeEvent(
    {
      kind: 23194,
      created_at: now(),
      tags: [['p', link.wallet], ['expiration', String(now() + 60)], ...(modern ? [['encryption', 'nip44_v2']] : [])],
      content: seal(JSON.stringify({ method, params })),
    },
    key,
  )
  return new Promise((resolve, reject) => {
    const finish = (act: () => void) => {
      clearTimeout(timer)
      stop()
      act()
    }
    const timer = setTimeout(() => finish(() => reject(new WalletError('unknown'))), timeout)
    // Relays do not store wallet replies: listen first, then ask.
    let asked = false
    const send = () => {
      if (asked) return
      asked = true
      void publishTo(link.relays, request).then((ok) => {
        if (!ok) finish(() => reject(new WalletError('offline')))
      })
    }
    setTimeout(send, 2500)
    const stop = net().subscribe(
      [{ kinds: [23195], authors: [link.wallet], '#p': [me], '#e': [request.id] }],
      {
        oneose: send,
        onevent: (e) => {
          if (e.pubkey !== link.wallet || !e.tags.some((t) => t[0] === 'e' && t[1] === request.id)) return
          let reply: NwcReply
          try {
            reply = JSON.parse(open(e.content)) as NwcReply
          } catch {
            return
          }
          finish(() => (reply.error ? reject(new WalletError(reply.error.code ?? 'OTHER')) : resolve(reply)))
        },
      },
      link.relays,
    )
  })
}

/** Wallet requests go to the wallet's own relays only. */
async function publishTo(relays: string[], event: Parameters<ReturnType<typeof net>['publish']>[0]): Promise<boolean> {
  return (await net().publish(event, relays, true)).ok > 0
}

interface WebLn {
  enable(): Promise<unknown>
  sendPayment(pr: string): Promise<{ preimage?: string }>
}
const webln = () => (globalThis as { webln?: WebLn }).webln

export interface Wallet {
  name: 'nwc' | 'webln' | 'demo'
  pay(invoice: string): Promise<void>
  /** Whole sats, or null if the wallet does not support get_balance. */
  balance(): Promise<number | null>
}

let demoWallet: Wallet | null = null
export function useDemoWallet(w: Wallet): void {
  demoWallet = w
}

/** The connected wallet, or null if the user has to scan a QR code. */
export function connectedWallet(): Wallet | null {
  if (demoWallet) return demoWallet
  const link = isFramed ? null : parseNwc(settings().nwc)
  if (link) {
    return {
      name: 'nwc',
      pay: async (invoice) => {
        // Neither result nor error: the payment may or may not have gone through.
        if (!(await nwcCall(link, 'pay_invoice', { invoice })).result) throw new WalletError('unknown')
      },
      balance: async () => {
        const reply = await nwcCall(link, 'get_balance', {}, 10000).catch(() => null)
        const msat = Number(reply?.result?.balance ?? Number.NaN)
        return msat >= 0 ? Math.floor(msat / 1000) : null
      },
    }
  }
  // No browser wallet in frames either, because of clickjacking.
  const ln = isFramed ? undefined : webln()
  if (ln) {
    return {
      name: 'webln',
      pay: async (invoice) => {
        await ln.enable()
        await ln.sendPayment(invoice)
      },
      // Asking for the balance would open the extension's window on every visit.
      balance: async () => null,
    }
  }
  return null
}
