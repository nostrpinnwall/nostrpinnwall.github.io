// Smoke test for other browsers. Runs inside the page and uses only the user
// interface. Every step returns a short text or throws.
window.steps = (() => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (what, check, ms = 12000) => {
    const end = Date.now() + ms
    for (;;) {
      const value = check()
      if (value) return value
      if (Date.now() > end) throw new Error(`timed out: ${what}`)
      await wait(50)
    }
  }
  const isVisible = (e) => !!e && e.getClientRects().length > 0
  const all = (css) => [...document.querySelectorAll(css)].filter(isVisible)
  const find = (css, text = '') => until(`${css} “${text}”`, () => all(css).find((e) => e.textContent.includes(text)))
  const click = async (css, text) => (await find(css, text)).click()
  const fill = async (css, value) => {
    const e = await find(css)
    e.focus()
    e.value = value
    e.dispatchEvent(new Event('input', { bubbles: true }))
    e.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const go = async (hash, css) => {
    location.hash = hash
    await wait(150)
    if (css) await find(css)
  }

  return {
    async welcome() {
      await find('dialog', 'Neu bei Pinwall?')
      await click('dialog .btn', 'Direkt zur Pinnwand')
      await until('welcome closed', () => !document.querySelector('dialog'))
      return 'greeted once'
    },

    async pin() {
      await fill('#search', 'erbach')
      const both = () => all('#results a').filter((a) => /^Erbach(Hessen|Baden)/.test(a.textContent))
      await until('both Erbachs', () => both().length === 2)
      both()
        .find((a) => a.textContent.includes('Hessen'))
        .click()
      await find('h1', 'Erbach (Hessen)')
      await fill('.blank textarea', 'Bohrmaschine zu verleihen')
      await click('.blank .chip', 'Biete')
      await fill('.sign input', 'Nadine')
      await click('.sign .btn')
      await find('.wall article', 'Bohrmaschine')
      await find('.wall article .who', 'Nadine')
      return 'note is up'
    },

    async setAddress(address) {
      await go('#/settings', 'h1')
      if (!isVisible(document.querySelector('#lud16'))) await click('.btn', 'Neuen Schlüssel erzeugen')
      await fill('#lud16', address)
      ;(await find('#lud16')).closest('form').querySelector('button').click()
      await find('.card .hint', 'Zaps kommen an')
      await go('#/b/erbach-he', '.wall article')
      return document.querySelector('.wall article .you') ? 'key is still there after a reload' : 'done'
    },

    async answer() {
      await go('#/b/erbach-he')
      ;(await find('.wall article .text', 'Bohrmaschine')).click()
      await fill('#reply', 'Passt Samstag?')
      await click('.reply .btn', 'Senden')
      await find('.answer', 'Passt Samstag?')
      return 'answered'
    },

    async seeAnswer() {
      await find('.badge', '1')
      await find('.wall .pill', '1 Antwort')
      return 'answer announced'
    },

    async requestInvoice() {
      await click('.actions:not(.minor) .btn', 'Danke zappen')
      await find('dialog[open]')
      await fill('#zap-amount', '2000')
      await until('amount in euros', () => all('dialog .hint').some((e) => /1,60\s€/.test(e.textContent)))
      await click('dialog .btn.big', 'QR-Code')
      const link = await find('dialog .qr-link')
      const box = link.querySelector('svg').getBoundingClientRect()
      if (box.width < 150 || Math.abs(box.width - box.height) > 2) throw new Error('QR code is distorted')
      return link.getAttribute('href').replace('lightning:', '')
    },

    async finishZap() {
      await find('dialog .jackpot', '2.000 Sats sind unterwegs!')
      await click('dialog .wish .btn', 'Nein')
      await find('dialog .wish', 'nicht noch einmal')
      await click('dialog .btn.big')
      await until('dialog closed', () => !document.querySelector('dialog'))
      await find('.zaps', '2.000')
      return 'zap counted'
    },

    async seeScore() {
      await find('.pill.lit', '2.000')
      return 'thanks are up to date'
    },

    async sendPrivately(text) {
      if (!location.hash.startsWith('#/inbox/')) {
        if (all('.actions .btn').length) await click('.actions .btn', 'Privat schreiben')
        else {
          await go('#/inbox')
          await click('.mail a', 'Wo wohnst du?')
        }
      }
      await fill('#dm', text)
      await click('.reply .btn', 'Senden')
      await find('.chat .mine', text)
      return 'sent'
    },

    async receivePrivately(text) {
      await find('.chat .theirs', text)
      return 'arrived'
    },

    async embed() {
      const frame = await find('pinwall-board iframe')
      const inside = await until('notes in the frame', () => {
        const d = frame.contentDocument
        return d?.querySelector('.wall article') && d
      })
      await until('frame adapts its height', () => frame.offsetHeight !== 640)
      await wait(400)
      const extra = inside.documentElement.scrollHeight - inside.documentElement.clientHeight
      if (extra > 1) throw new Error(`second scroll bar (${extra}px)`)
      const { backgroundColor } = frame.contentWindow.getComputedStyle(inside.querySelector('.sign .btn'))
      if (backgroundColor !== 'rgb(15, 76, 100)') throw new Error(`accent colour missing: ${backgroundColor}`)
      return 'frame grows, colour fits'
    },

    async fitsScreen() {
      const wrong = []
      const cut = (e) => {
        const box = e.getBoundingClientRect()
        return box.width && !e.closest('.scroll, .strips, .sr') && (box.right > innerWidth + 1 || box.left < -1)
      }
      const pages = [
        '#/',
        '#/b/erbach-he',
        '#/settings',
        '#/embed/erbach-he',
        '#/poster/erbach-he',
        '#/legal',
        '#/inbox',
      ]
      for (const hash of pages) {
        await go(hash, 'main')
        await wait(250)
        const over = document.documentElement.scrollWidth - innerWidth
        if (over > 0) wrong.push(`${hash} is ${over}px too wide`)
        const parts = [...document.querySelectorAll('button, a, input, select, textarea')].filter(cut)
        if (parts.length)
          wrong.push(`${hash} cuts off ${parts.map((e) => e.ariaLabel || e.textContent.trim().slice(0, 20) || e.id)}`)
      }
      if (wrong.length) throw new Error(wrong.join('; '))
      return `${pages.length} pages fit`
    },
  }
})()
