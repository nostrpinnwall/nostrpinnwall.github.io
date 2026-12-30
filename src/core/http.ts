const MAX_BYTES = 300_000

/** AbortSignal.timeout is missing in browsers from before 2022. */
function timeout(ms: number): AbortSignal {
  const c = new AbortController()
  setTimeout(() => c.abort(), ms)
  return c.signal
}

export const request = (url: string, init: RequestInit = {}, ms = 10000): Promise<Response> =>
  fetch(url, { signal: timeout(ms), credentials: 'omit', referrerPolicy: 'no-referrer', ...init })

/** Fetches a small JSON object from an untrusted server. */
export async function getJson(url: string, init?: RequestInit, ms?: number): Promise<Record<string, unknown>> {
  const r = await request(url, init, ms)
  // Read in chunks, because the server may never stop sending.
  const reader = r.body?.getReader()
  if (!reader) throw new Error('bad-answer')
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_BYTES) {
      void reader.cancel().catch(() => undefined)
      throw new Error('bad-answer')
    }
    text += decoder.decode(value, { stream: true })
  }
  const j: unknown = JSON.parse(text + decoder.decode())
  if (!j || typeof j !== 'object') throw new Error('bad-answer')
  return j as Record<string, unknown>
}
