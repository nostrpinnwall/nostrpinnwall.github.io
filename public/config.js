/*
 * Pinwall settings: the only file you need to change before publishing your copy.
 * Changes take effect at once, no new build needed. (Deutsch: README.de.md)
 *
 * Out of the box this is a demo. For a real board set at least demoOnly, operator,
 * contact, boards and moderators. Whoever publishes a copy runs it and is
 * responsible for it.
 */
window.PINWALL_CONFIG = {
  // true: a demo with made-up notes. Nobody can publish anything, and the browser
  // refuses every connection to the outside.
  demoOnly: true,

  operator: '', // name, with postal address where the law asks for it
  contact: '', // email address, also for complaints about notes
  imprintUrl: '', // your own legal notice, if you have one
  privacyUrl: '', // your privacy policy
  sourceUrl: '', // where visitors find the source code

  // How it looks at first: 'bright' (four colours) or 'mono' (black and white). Visitors
  // can switch. Also possible: 'plain', 'plain-dark', 'purple' and 'light'.
  theme: 'bright',

  // Show only these boards, for example ["my-club"]. Empty: every board on Nostr.
  // Strongly recommended for a real board. Otherwise anybody can open any board in
  // the world under your address.
  boards: [],

  // Public keys (npub1…) whose reports hide a note for everybody on this copy.
  moderators: [],

  // Show notes and answers from these people only (npub1…). Empty: everybody. The
  // strongest protection against spam, because strangers cannot interfere at all.
  members: [],

  // Emergency brake against floods: computing work per note, in bits. 0 = off.
  // 16 costs writers a second or two, but also hides all notes from other Nostr
  // apps that do not bring that work along.
  minPow: 0,

  // Reports hide a note by themselves once this share of the people who write on
  // the board agrees, in percent. At least 3 and at most 10 people, for unlawful or
  // sexual content 2 to 5. Strangers count half. 0: only moderators can hide notes.
  autoHidePercent: 10,

  // Refuse phone numbers, email addresses and account numbers in notes, and mask
  // them in notes from other Nostr apps.
  hideContacts: true,

  // Offer to load pictures when a note links to one. false: links only.
  loadImages: true,

  // Lets people add a photo to a note. Address of a Blossom server that accepts
  // uploads, and its terms of use, for example 'https://blossom.nostr.build' and
  // 'https://nostr.build/tos/'. Needs loadImages. Empty: no uploads.
  photoServer: '',
  photoTerms: '',

  // Do not show notes older than this many days. 0: no limit.
  maxAgeDays: 0,

  relays: ['wss://offchain.pub', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom'],

  // Pinwall checks incoming zaps by itself with the large wallet providers. For
  // unknown addresses it asks first, because the check shows the reader's IP
  // address to that server. Add providers you trust here.
  walletHosts: [],

  // Exchange rate for amounts in money. Empty: sats only.
  priceUrl: 'https://mempool.space/api/v1/prices',

  // Lightning address (name@wallet.example) of whoever receives donations. Shown
  // as a QR code on a page of its own. Empty: no such page.
  supportAddress: '',

  // Public Nostr key (npub1…) of the same person, for a share of every zap. Paid to
  // supportAddress, or to the address in the Nostr profile if that is empty. Nobody
  // gives by default: Pinwall asks once and remembers the answer.
  supportNpub: '',
  supportChoices: [5, 10, 20], // percent of each zap, at most 20
}
