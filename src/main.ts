import { config } from './core/config'
import { startDemo } from './core/demo'
import { forceLang } from './core/i18n'
import { startApp } from './ui/app'
import { ctx } from './ui/context'

// Tightens the policy from index.html, so a public demo cannot connect anywhere.
if (config.demoOnly) {
  const rule = document.createElement('meta')
  rule.httpEquiv = 'Content-Security-Policy'
  rule.content = "connect-src 'self'; img-src 'self' data:; frame-src 'self'"
  document.head.append(rule)
}

forceLang(ctx.lang)
if (ctx.demo) await startDemo()
startApp(document.querySelector<HTMLElement>('#app')!)

if (!ctx.embed && !ctx.demo && 'serviceWorker' in navigator && location.protocol === 'https:') {
  // Trusted Types are enforced, so the URL has to come from a policy.
  const types = (
    globalThis as {
      trustedTypes?: { createPolicy(name: string, rules: object): { createScriptURL(x: string): string } }
    }
  ).trustedTypes
  const url = types?.createPolicy('pinwall', { createScriptURL: () => 'sw.js' }).createScriptURL('') ?? 'sw.js'
  const register = () => void navigator.serviceWorker?.register(url).catch((e: unknown) => console.warn('Pinwall:', e))
  // The module may run after the load event.
  if (document.readyState === 'complete') register()
  else addEventListener('load', register)
}
