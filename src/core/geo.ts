const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

export interface Point {
  lat: number
  lon: number
}

export function encodeGeohash({ lat, lon }: Point, precision: number): string {
  let latLo = -90,
    latHi = 90,
    lonLo = -180,
    lonHi = 180
  let hash = '',
    bits = 0,
    value = 0,
    even = true
  while (hash.length < precision) {
    if (even) {
      const mid = (lonLo + lonHi) / 2
      if (lon >= mid) {
        value = value * 2 + 1
        lonLo = mid
      } else {
        value *= 2
        lonHi = mid
      }
    } else {
      const mid = (latLo + latHi) / 2
      if (lat >= mid) {
        value = value * 2 + 1
        latLo = mid
      } else {
        value *= 2
        latHi = mid
      }
    }
    even = !even
    if (++bits === 5) {
      hash += BASE32[value]
      bits = 0
      value = 0
    }
  }
  return hash
}

export interface Cell extends Point {
  latSpan: number
  lonSpan: number
}

export function decodeGeohash(hash: string): Cell | null {
  if (!/^[0-9bcdefghjkmnp-z]{1,12}$/.test(hash)) return null
  let latLo = -90,
    latHi = 90,
    lonLo = -180,
    lonHi = 180,
    even = true
  for (const char of hash) {
    const value = BASE32.indexOf(char)
    if (value < 0) return null
    for (let bit = 4; bit >= 0; bit--) {
      const one = (value >> bit) & 1
      if (even) {
        const mid = (lonLo + lonHi) / 2
        if (one) lonLo = mid
        else lonHi = mid
      } else {
        const mid = (latLo + latHi) / 2
        if (one) latLo = mid
        else latHi = mid
      }
      even = !even
    }
  }
  return { lat: (latLo + latHi) / 2, lon: (lonLo + lonHi) / 2, latSpan: latHi - latLo, lonSpan: lonHi - lonLo }
}

/** The cell and its eight neighbours. */
export function neighbourhood(hash: string): string[] {
  const cell = decodeGeohash(hash)
  if (!cell) return []
  const out = new Set<string>()
  for (const dy of [0, -1, 1]) {
    for (const dx of [0, -1, 1]) {
      const lat = cell.lat + dy * cell.latSpan
      if (lat > 90 || lat < -90) continue
      const lon = ((cell.lon + dx * cell.lonSpan + 540) % 360) - 180
      out.add(encodeGeohash({ lat, lon }, hash.length))
    }
  }
  return [...out]
}

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)))
}

/**
 * Notes carry an approximate location: five characters are a cell of about
 * 5 × 3 km. Shorter prefixes are tagged as well, because relays match exactly.
 */
export const PIN_PRECISION = 5
export function geohashLadder(hash: string): string[] {
  const h = hash.slice(0, PIN_PRECISION)
  return h.length < 3 ? [] : Array.from({ length: h.length - 2 }, (_, i) => h.slice(0, i + 3))
}
