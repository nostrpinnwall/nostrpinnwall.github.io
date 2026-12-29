import { config } from './config'
import { getJson } from './http'
import { currency } from './i18n'
import { settings } from './store'

let price: { rate: number; currency: string; at: number } | null = null

/** Price of one bitcoin in the reader's currency, or null if it is unknown or switched off. */
export async function fiatPerBtc(): Promise<number | null> {
  if (!settings().showFiat || !config.priceUrl) return null
  const wanted = currency()
  if (price?.currency === wanted && Date.now() - price.at < 600000) return price.rate
  try {
    const rate = Number((await getJson(config.priceUrl))[wanted])
    if (!(rate > 0)) return null
    price = { rate, currency: wanted, at: Date.now() }
    return rate
  } catch {
    return null
  }
}
export const satsToFiat = (sats: number, rate: number): number => (sats / 1e8) * rate
export const fiatToSats = (amount: number, rate: number): number => Math.round((amount / rate) * 1e8)
