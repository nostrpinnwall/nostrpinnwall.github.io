/*! Pinwall embed, MIT licence. <pinwall-board board="my-club"></pinwall-board> */
;(() => {
  const script = document.currentScript
  const base = script?.src ? script.src.replace(/[^/]*(\?.*)?$/, '') : ''
  if (!base || !window.customElements || customElements.get('pinwall-board')) return
  const { origin } = new URL(base)
  const PASSED_ON = ['layout', 'theme', 'accent', 'names', 'mods', 'lang', 'demo']

  class PinwallBoard extends HTMLElement {
    static get observedAttributes() {
      return ['board', 'height', ...PASSED_ON]
    }

    connectedCallback() {
      this.listen ??= this.onMessage.bind(this)
      window.addEventListener('message', this.listen)
      this.render()
    }

    disconnectedCallback() {
      window.removeEventListener('message', this.listen)
    }

    attributeChangedCallback() {
      if (this.isConnected && this.frame) this.render()
    }

    render() {
      // Without a board attribute every domain gets a board of its own.
      const board = this.getAttribute('board') || location.hostname.replace(/^www\./, '') || 'pinwall'
      const query = new URLSearchParams({ embed: '1', board })
      for (const name of PASSED_ON) {
        const value = this.getAttribute(name)
        if (value) query.set(name, value)
      }
      const src = `${base}?${query}`
      const height = this.getAttribute('height') || '640'
      if (!this.frame) {
        this.style.display ||= 'block'
        this.frame = document.createElement('iframe')
        this.frame.title = `Pinwall ${board}`
        this.frame.allow = 'clipboard-write'
        this.frame.loading = 'lazy'
        this.frame.referrerPolicy = 'no-referrer'
        this.frame.style.cssText =
          'display:block;width:100%;border:0;border-radius:inherit;background:none;color-scheme:normal'
        this.append(this.frame)
      }
      this.auto = height === 'auto'
      this.frame.style.height = `${this.auto ? 640 : Math.max(200, Number.parseInt(height, 10) || 640)}px`
      if (this.frame.src !== src) this.frame.src = src
    }

    onMessage(event) {
      if (!this.auto || event.source !== this.frame?.contentWindow || event.origin !== origin) return
      const { data } = event
      // After a change of page inside the frame, show the top of the board.
      if (data?.pinwall === 'top' && this.frame.getBoundingClientRect().top < 0) this.frame.scrollIntoView()
      if (data?.pinwall === 'height' && data.height > 0) {
        this.frame.style.height = `${Math.min(Math.max(320, data.height), 20000)}px`
      }
    }
  }
  customElements.define('pinwall-board', PinwallBoard)
})()
