<p align="center"><img src="public/wordmark-bright.svg" alt="Pinwall" width="420"></p>

<p align="center">
  <b>The open noticeboard for your place.</b><br>
  Pin a note, get an answer, say thanks in sats. No account, no ads, no server.
</p>

<p align="center"><a href="README.de.md">Deutsch</a></p>

![A neighbourhood board with notes about a power drill, a washing machine and a shared ride](docs/images/board-en.png)

Pinwall is a small web app on top of [Nostr](https://nostr.com). Every town, club or topic has its own board. Notes are ordinary Nostr notes with a tag, thank-yous are Lightning zaps, and the whole app is a folder of static files.

- No sign-up: the first note creates a key in the browser. Existing Nostr users sign in with an extension.
- 22,000 places in Germany, Austria, Switzerland, Liechtenstein, Luxembourg, the UK, Ireland, the US, Canada, Australia and New Zealand are built in. Anything else works as a free tag.
- Boards can be embedded in any website with an iframe or a script, including a plain theme.
- Short guides for people who do not know Nostr or Lightning: backing up the key, setting up a wallet, receiving a first zap.
- Private messages are end-to-end encrypted (NIP-17), for addresses and phone numbers.
- Zaps go directly from wallet to wallet. Every invoice is checked before it is paid.
- Themes in colour and in black and white, each light or dark. The logo on the front page is a playable pinball table.
- English and German.

| A note with its answers | Embedded in a club website |
| --- | --- |
| <img src="docs/images/note-en.png" alt="A note on a phone, with a zap and answers" width="260"> | <img src="docs/images/embed-en.png" alt="The plain theme on the website of a paragliding club" width="560"> |

<details>
<summary>The same board in black and white</summary>

![The board in black and white, with a dot-matrix headline](docs/images/mono-en.png)

</details>

## Try it

You need Node.js 18.19 or newer.

```bash
npm ci
npm run dev
```

Open <http://localhost:4321>. This is a demo: everything happens in your browser, nothing is published and no money moves.

## Run your own board

A copy is a demo until you decide otherwise.

1. Press **Use this template** or fork the repository.
2. Edit [`public/config.js`](public/config.js), the only file you need to touch:

   | Setting | Meaning |
   | --- | --- |
   | `demoOnly: false` | Turns the demo into a real board |
   | `operator`, `contact` | Who runs this copy. Yours, not those of this project |
   | `theme` | The look at first: `bright` or `mono`. Visitors can switch |
   | `boards: ["my-club"]` | Only these boards can be opened under your address |
   | `moderators` | Public keys whose reports hide a note for everybody |
   | `members` | Optional: only these people are shown. The strongest protection against spam |
   | `autoHidePercent` | Reports hide a note without a moderator, see [Moderation](#moderation) |
   | `photoServer`, `photoTerms` | Lets people add photos, stored at a [Blossom](https://github.com/hzrd149/blossom) server of your choice |
   | `hideContacts`, `loadImages`, `maxAgeDays`, `minPow` | Further limits, explained in the file |
   | `supportAddress`, `supportNpub` | Optional donations: a page with a QR code, and a share of every zap |

3. Under **Settings › Pages** choose **GitHub Actions**, then start the workflow **Publish to GitHub Pages** under **Actions**. Any other web host works too: run `npm run build` and upload `dist/`.

To keep your name and address out of the repository, put your whole `config.js` into the repository secret `SITE_CONFIG` instead. The workflow uses it if it is there.

**Whoever publishes a copy runs it and is responsible for it**, including legal notices, privacy information and taking down unlawful notes where the law asks for that. The only copy run by the author of Pinwall is <https://nostrpinnwall.github.io>. All others belong to somebody else, whatever their legal notice says: this project does not see their content and cannot remove anything there.

Use a domain of its own for a real board. Keys live in the browser storage of the address, and all projects under `name.github.io` share that storage.

## Embed a board

Open a board, press the code symbol and copy. The iframe is the safer option, because it cannot change anything on your page:

```html
<iframe src="https://YOUR-ADDRESS/?embed=1&board=my-club&theme=plain" title="Noticeboard"
  style="width:100%;height:640px;border:0" allow="clipboard-write"></iframe>
```

The script adapts the height to the content:

```html
<script src="https://YOUR-ADDRESS/embed.js" async></script>
<pinwall-board board="my-club" theme="plain" accent="#0f4c64" height="auto"></pinwall-board>
```

| Attribute | Values |
| --- | --- |
| `board` | Which board. Without it, every domain gets its own |
| `theme` | `bright` (four colours), `mono` (black and white), `plain` and `plain-dark` (blend in), `purple` and `light` (the pinball look of the first drafts) |
| `accent` | Button colour of the plain themes, as `#rrggbb` |
| `layout` | `board` or `list` |
| `height` | Pixels or `auto` |
| `names` | `1`: no note without a name |
| `mods` | npubs whose reports hide a note, separated by commas |
| `lang` | `en` or `de`. Without it, the reader's browser decides |

Two complete pages: [club](public/examples/club.html) and [neighbourhood blog](public/examples/neighbourhood.html).

## Moderation

Boards should run with very little attention:

- Reports hide a note once 10% of the people who write on the board agree, but at least 3 and at most 10 people. For unlawful or sexual content it takes 2 to 5. The limits are there because a plain percentage would let one person clear a small board and would never be reached on a large one.
- Reports by people who have never written on the board count half and can hide a quarter of it at most.
- A report by a moderator hides a note at once. *Let it stand* brings a note back for good.
- Authors see the reason and whom to write to. The legal page states the rules and thresholds, and that the decision is automatic.
- Phone numbers, email addresses and account numbers are refused, and masked in notes from other apps.

This uses NIP-56 (reports), NIP-32 (approvals) and NIP-36 (content warnings), and follows Articles 14, 16 and 17 of the EU Digital Services Act. It does not replace a person who reads complaints.

## How it works

```mermaid
flowchart LR
  A[Browser with Pinwall] -->|notes, answers, encrypted messages| R[(Nostr relays)]
  A -->|asks for an invoice| W[Wallet provider of the recipient]
  A -->|pays| L[Your own Lightning wallet]
  W -->|zap receipt| R
```

| Part | Standard |
| --- | --- |
| Notes and answers | Kind 1 with the tag `pinwall_<place>`, NIP-10, NIP-40 (expiry), NIP-09 (removal) |
| Place | Geohash with at most 5 characters, about 5 km |
| Zaps and optional donations | NIP-57 including zap splits |
| Wallets | NIP-47 (Nostr Wallet Connect), WebLN, or a QR code |
| Keys | In the browser or through NIP-07 |
| Where to find people | NIP-65 and kind 10050, announced once for keys made here |
| Private messages | NIP-17, NIP-44, NIP-59 |
| Photos | Blossom (BUD-02, BUD-11), NIP-92 |
| Moderation and floods | NIP-56, NIP-32, NIP-36, NIP-13 |

Writing `#pinwall_erbach_he` in any other Nostr app puts the note on the board of Erbach in Hesse.

### The code

TypeScript without a framework. The runtime dependencies are `nostr-tools`, `qrcode-generator` and `@scure/base`.

| Path | Contents |
| --- | --- |
| [`src/core/`](src/core) | Logic without an interface: keys, notes, zaps, messages. Does not import from `src/ui/` |
| [`src/core/net.ts`](src/core/net.ts) | Connection to the relays. The demo and the tests replace it with one in memory |
| [`src/core/lnurl.ts`](src/core/lnurl.ts), [`zaps.ts`](src/core/zaps.ts), [`wallet.ts`](src/core/wallet.ts) | Lightning addresses and invoices, zaps and receipts, connected wallets |
| [`src/core/moderation.ts`](src/core/moderation.ts) | Decides which reported notes are hidden |
| [`src/core/text.ts`](src/core/text.ts) | Cleans untrusted text, detects secrets and contact data |
| [`src/ui/`](src/ui) | Pages and components. User content is only ever inserted as text nodes |
| [`src/locales/`](src/locales) | English and German. A missing translation does not compile |

### Tests

| Command | What it does |
| --- | --- |
| `npm test` | Types and unit tests |
| `npm run test:e2e` | 40 end-to-end tests with a local relay and simulated wallets |
| `npm run test:edge` | Offline use, lost relays, full storage, old browsers, slow networks |
| `npm run test:attacks` | 47 attacks by a hostile relay, wallet server and website |
| `npm run lint` | Formatting and linter |

The browser tests need Chromium or Chrome (`CHROME=/path/to/browser`). They only connect to your own machine. There is also a smoke test for [Firefox](tests/browsers/firefox.mjs) and [WebKit](tests/browsers/webkit.py).

## Good to know

- Notes are public. Taking one down asks the relays to delete it; nobody can force them.
- A lost key cannot be restored. Pinwall reminds people to back it up.
- Zaps are final. There is no buyer protection.
- A zap receipt only says that the recipient's wallet provider reports a payment. Pinwall checks its signature, amount and account and counts every invoice once. It is no proof (NIP-57), and people who change their wallet provider lose the count of older zaps.
- The balance at the top appears only with a wallet connected through NIP-47 that allows reading it.
- Keys are stored unencrypted in the browser, as in most Nostr web apps.
- An open board can be flooded by somebody with very many keys. `members` or `minPow` stop that.
- Hiding works on the page of this copy. The note stays on the Nostr relays.
- There has been no independent security audit yet.

Found a vulnerability? See [SECURITY.md](SECURITY.md). Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE). Places by [GeoNames](https://www.geonames.org) (CC BY 4.0), fonts Luckiest Guy (Apache 2.0), Barlow and Doto (OFL 1.1). The build writes all third-party notices to `THIRD-PARTY-LICENCES.txt`.

Pinwall is a hobby project without any warranty. It does not broker deals or hold money.
