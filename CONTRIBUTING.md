# Contributing

Bug reports, translations and small fixes are welcome. For anything larger, please open an issue first. German is fine.

```bash
npm ci
npm run dev          # demo on http://localhost:4321
npm run relay        # a test relay in memory, ws://127.0.0.1:7447
```

Before opening a pull request:

```bash
npm run format
npm run lint
npm test
npm run test:e2e
npm run test:edge
npm run test:attacks
```

## Ground rules

- No server, no tracking, and no new runtime dependency without a very good reason.
- Treat text from others as hostile. Build elements with `h()` from `src/ui/dom.ts`, never with HTML strings, and pass text through `clean()`.
- `src/core/` does not import from `src/ui/`.
- Add every text to both `src/locales/en.ts` and `src/locales/de.ts`.
- Notes on Nostr refer to the tags in `places.json` and `places-en.json`, so these must never change. `npm run places` refuses to drop one.
- Add an attack that got through before to `tests/attacks.mjs` with every security fix.
- Do not test against other people's relays or websites.

By contributing you agree to publish your work under the licence of the project.
