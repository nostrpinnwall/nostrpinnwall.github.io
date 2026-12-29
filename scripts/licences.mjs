import { readFileSync } from 'node:fs'

const BUNDLED = ['nostr-tools', '@noble/curves', '@noble/hashes', '@noble/ciphers', '@scure/base']

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`

/** Licence notices of all bundled packages and fonts. */
export function thirdPartyLicences() {
  const parts = [
    'Pinwall is licensed under the MIT licence (see LICENSE).\nIt contains the following work by others:',
    ...BUNDLED.map((name) => `${name}\n\n${readFileSync(`node_modules/${name}/LICENSE`, 'utf8').trim()}`),
    // This package ships without a licence file; the notice stands in its source.
    `qrcode-generator\n\nThe MIT License (MIT)\nCopyright (c) 2009 Kazuhiko Arase\n\n${MIT}\n\nThe word "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.`,
    'Places: GeoNames (https://www.geonames.org), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), shortened and rearranged.',
    'Fonts: Luckiest Guy (Apache 2.0), Barlow and Doto (OFL 1.1). Their licences are in the folder "fonts".',
  ]
  return `${parts.join('\n\n----------------------------------------\n\n')}\n`
}
