# Security

## Reporting a vulnerability

Please do not open a public issue. Use **Security › Report a vulnerability** on GitHub instead; the report stays private until there is a fix. Pinwall is a hobby project, so there is no guaranteed response time and no bounty.

*Auf Deutsch geht es genauso.*

Only the latest version gets fixes. Whoever runs a copy has to update it.

## What Pinwall protects, and how

| Risk | Defence |
| --- | --- |
| Text from strangers becomes code | Text only ever becomes text nodes. A strict content security policy and Trusted Types back that up |
| A page that embeds Pinwall steals keys or money | Inside a foreign frame there is no key import, no connected wallet and no copying of secrets |
| A wallet server asks for more than agreed | The amount in the invoice has to match before any wallet sees it. Large amounts need a second yes |
| A secret key ends up in a note | Pinwall refuses to publish texts that contain an nsec or a wallet link |
| Authors learn who reads their notes | Images and zap checks with unknown servers wait for a tap |
| Addresses in profiles point into the home network | Local names and IP addresses are refused |
| False reports from fresh keys clear a board | Strangers count half and can hide a quarter of a board at most |
| Somebody publishes a neighbour's phone number | Contact data is refused and masked |
| A photo reveals where it was taken | Photos are drawn again in the browser before the upload, which removes all metadata |
| Floods | Limits per person and per board, optional member list, optional proof of work |

`npm run test:attacks` tries all of this against a local copy.

## Known limits

- Keys are stored unencrypted in the browser. Malware or a hostile browser extension can read them. A NIP-07 extension is safer.
- Whoever controls the address a copy is served from controls its code. Protect hosting accounts with a second factor.
- Relays see the IP addresses of everybody who connects.
- There has been no independent audit.
