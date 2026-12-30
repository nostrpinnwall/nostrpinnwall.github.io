# Changelog

## 1.2.0

- Photos: chosen or taken on the phone, made smaller, freed of their location and stored at a Blossom server set by `photoServer`
- Photos are deleted there when their note is taken down or has expired
- The board marks notes that have a photo
- Profile lookups are bundled, so relays no longer refuse them on busy boards and zaps are not missing
- The inbox only lists answers that the board shows as well
- The operator can be zapped without a Nostr profile and is not asked to donate to themselves

## 1.1.1

- A loaded picture no longer disappears when an answer arrives

## 1.1.0

- A donation page with a QR code, set by `supportAddress` in `config.js`
- The optional share of every zap goes to that address, even without a Nostr profile

## 1.0.0

First public version.

- Boards for places, clubs and topics on Nostr, with notes, answers, expiry and removal
- Zaps through Nostr Wallet Connect, WebLN or QR code, with optional donations
- The balance of a connected wallet at the top of the page
- Encrypted private messages and an inbox
- Themes in colour and in black and white, each light or dark
- Notes can be moved with the mouse, and the logo is a playable pinball table
- Embedding by iframe or script, with plain themes
- Automatic moderation: reports, reasons for authors, approvals by moderators, masked contact data
- Member lists and limits against spam
- First steps for beginners: backing up the key, getting a wallet, receiving and sending thanks
- An info button that explains the symbols
- A guided demo on the first visit, legal notice and privacy page
- Installable, starts without a connection
- English and German
