<p align="center"><img src="public/wordmark-bright.svg" alt="Pinwall" width="420"></p>

<p align="center">
  <b>Die offene Pinnwand für deinen Ort.</b><br>
  Zettel anpinnen, Antwort bekommen, mit Sats Danke sagen. Ohne Konto, ohne Werbung, ohne Server.
</p>

<p align="center"><a href="README.md">English</a></p>

![Eine Nachbarschafts-Pinnwand mit Zetteln zu Bohrmaschine, Waschmaschine und Mitfahrt](docs/images/board-de.png)

Pinwall ist eine kleine Web-App auf Basis von [Nostr](https://nostr.com). Jeder Ort, jeder Verein und jedes Thema hat eine eigene Pinnwand. Zettel sind normale Nostr-Notizen mit einem Tag, das Danke ist ein Zap über Lightning, und die ganze App besteht aus einem Ordner voller Dateien.

- Keine Anmeldung: Der erste Zettel erzeugt einen Schlüssel im Browser. Wer Nostr schon nutzt, meldet sich mit einer Erweiterung an.
- 22.000 Orte in Deutschland, Österreich, der Schweiz, Liechtenstein, Luxemburg und sechs englischsprachigen Ländern sind eingebaut. Alles andere geht als freier Tag.
- Pinnwände lassen sich per iframe oder Skript in jede Webseite einbetten, auch in einer schlichten Ansicht.
- Kurze Anleitungen für alle, die Nostr und Lightning nicht kennen: Schlüssel sichern, Wallet einrichten, den ersten Zap empfangen.
- Private Nachrichten sind Ende-zu-Ende-verschlüsselt (NIP-17), zum Beispiel für Adressen und Telefonnummern.
- Zaps gehen direkt von Wallet zu Wallet. Jede Rechnung wird vor dem Bezahlen geprüft.
- Farbig oder schwarz-weiß, jeweils hell oder dunkel. Das Logo auf der Startseite ist ein spielbarer Flipper.
- Deutsch und Englisch.

| Ein Zettel mit Antworten | Eingebettet auf einer Vereinsseite |
| --- | --- |
| <img src="docs/images/note-de.png" alt="Ein Zettel auf dem Handy, mit Zap und Antworten" width="260"> | <img src="docs/images/embed-de.png" alt="Die schlichte Ansicht auf der Seite eines Gleitschirmvereins" width="560"> |

<details>
<summary>Dieselbe Pinnwand in Schwarz-Weiß</summary>

![Die Pinnwand in Schwarz-Weiß, mit einer Überschrift aus Leuchtpunkten](docs/images/mono-de.png)

</details>

## Ausprobieren

Du brauchst Node.js ab Version 18.19.

```bash
npm ci
npm run dev
```

Dann <http://localhost:4321> öffnen. Das ist eine Vorführung: Alles bleibt in deinem Browser, nichts wird veröffentlicht, kein Geld fließt.

## Eine eigene Pinnwand betreiben

Jede Kopie ist eine Vorführung, bis du es änderst.

1. Oben auf **Use this template** oder **Fork** drücken.
2. [`public/config.js`](public/config.js) ausfüllen, die einzige Datei, die du anfassen musst:

   | Einstellung | Bedeutung |
   | --- | --- |
   | `demoOnly: false` | Macht aus der Vorführung eine echte Pinnwand |
   | `operator`, `contact` | Wer diese Kopie betreibt. Deine Angaben, nicht die dieses Projekts |
   | `theme` | Das Aussehen zu Beginn: `bright` (farbig) oder `mono` (schwarz-weiß). Wechseln können alle selbst |
   | `boards: ["mein-verein"]` | Nur diese Pinnwände lassen sich unter deiner Adresse öffnen |
   | `moderators` | Öffentliche Schlüssel, deren Meldung einen Zettel für alle ausblendet |
   | `members` | Freiwillig: Nur diese Leute werden angezeigt. Der stärkste Schutz vor Spam |
   | `autoHidePercent` | Meldungen blenden Zettel von selbst aus, siehe [Moderation](#moderation) |
   | `photoServer`, `photoTerms` | Erlaubt Fotos an Zetteln. Sie liegen bei einem [Blossom](https://github.com/hzrd149/blossom)-Server deiner Wahl |
   | `hideContacts`, `loadImages`, `maxAgeDays`, `minPow` | Weitere Regeln, die von allein greifen |
   | `supportAddress`, `supportNpub` | Freiwillige Spenden: eine Seite mit QR-Code und ein Anteil an jedem Zap |

3. Unter **Settings › Pages** „GitHub Actions“ wählen, dann unter **Actions** den Ablauf „Publish to GitHub Pages“ starten. Jeder andere Webspace geht auch: `npm run build` und den Ordner `dist/` hochladen.

Sollen Name und Anschrift nicht im Code stehen, leg deine ganze `config.js` als Repository-Geheimnis (Secret) `SITE_CONFIG` ab. Der Ablauf nimmt sie, wenn es sie gibt.

**Wer eine Kopie veröffentlicht, betreibt sie und ist für sie verantwortlich**, je nach Land mit Impressum, Datenschutzerklärung und zügigem Entfernen rechtswidriger Zettel. Die einzige Kopie, die der Autor von Pinwall selbst betreibt, ist <https://nostrpinnwall.github.io>. Alle anderen gehören jemand anderem, egal was in ihrem Impressum steht: Dieses Projekt sieht ihre Inhalte nicht und kann dort nichts löschen.

Nimm für eine echte Pinnwand eine eigene Domain. Schlüssel liegen im Browserspeicher der Adresse, und alle Projekte unter `name.github.io` teilen sich diesen Speicher.

## Einbetten

Pinnwand öffnen, auf das Code-Symbol drücken, kopieren. Am vorsichtigsten ist ein iframe, denn er kann nichts an deiner Seite verändern:

```html
<iframe src="https://DEINE-ADRESSE/?embed=1&board=mein-verein&theme=plain" title="Pinnwand"
  style="width:100%;height:640px;border:0" allow="clipboard-write"></iframe>
```

Das Skript ist bequemer und wächst mit dem Inhalt:

```html
<script src="https://DEINE-ADRESSE/embed.js" async></script>
<pinwall-board board="mein-verein" theme="plain" accent="#0f4c64" height="auto"></pinwall-board>
```

| Attribut | Werte |
| --- | --- |
| `board` | Welche Pinnwand. Fehlt es, bekommt jede Domain ihre eigene |
| `theme` | `bright` (farbig), `mono` (schwarz-weiß), `plain` und `plain-dark` (schlicht, passen sich an), `purple` und `light` (der Flipper-Look der ersten Entwürfe) |
| `accent` | Farbe der Knöpfe in den schlichten Ansichten, als `#rrggbb` |
| `layout` | `board` (Pinnwand) oder `list` (Liste) |
| `height` | Pixel oder `auto` |
| `names` | `1`: kein Zettel ohne Namen |
| `mods` | npubs, deren Meldung einen Zettel ausblendet, durch Komma getrennt |
| `lang` | `de` oder `en`. Fehlt es, entscheidet der Browser |

Zwei fertige Seiten: [Verein](public/examples/verein.html) und [Nachbarschaft](public/examples/nachbarschaft.html).

## Moderation

Eine Pinnwand soll mit wenig Aufwand laufen:

- Meldungen blenden einen Zettel aus, sobald 10 % der Leute zustimmen, die auf der Pinnwand schreiben, mindestens aber 3 und höchstens 10. Bei Rechtswidrigem oder Sexuellem reichen 2 bis 5. Ein reiner Prozentwert würde einem Einzelnen erlauben, eine kleine Pinnwand zu leeren, und auf einer großen nie erreicht.
- Meldungen von Leuten, die hier noch nie geschrieben haben, zählen halb und können höchstens ein Viertel der Pinnwand ausblenden.
- Die Meldung eines Moderators wirkt sofort. „Zeigen lassen“ holt einen Zettel dauerhaft zurück.
- Wer betroffen ist, sieht den Grund und an wen er sich wenden kann. Die Regeln stehen im Impressum, auch dass automatisch entschieden wird.
- Telefonnummern, E-Mail-Adressen und Kontonummern werden abgelehnt und in Zetteln aus anderen Apps unkenntlich gemacht.

Grundlage sind NIP-56 (Meldungen), NIP-32 (Freigaben) und NIP-36 (Warnhinweise) sowie die Artikel 14, 16 und 17 des Digital Services Act. Einen Menschen, der Beschwerden liest, ersetzt das nicht.

## Gut zu wissen

- Zettel sind öffentlich. „Abhängen“ bittet die Nostr-Server um Löschung, erzwingen kann das niemand.
- Ein verlorener Schlüssel lässt sich nicht wiederherstellen. Pinwall erinnert ans Sichern.
- Zaps sind endgültig. Einen Käuferschutz gibt es nicht.
- Eine Zap-Quittung sagt nur, dass der Wallet-Anbieter eine Zahlung meldet. Pinwall prüft Unterschrift, Betrag und Konto und zählt jede Rechnung einmal. Ein Beweis ist das nicht.
- Das Guthaben oben erscheint nur mit einem verbundenen Wallet, das das Ablesen erlaubt.
- Schlüssel liegen unverschlüsselt im Browser, wie bei den meisten Nostr-Web-Apps.
- Eine offene Pinnwand lässt sich mit sehr vielen Schlüsseln zumüllen. `members` oder `minPow` verhindern das.
- Ausgeblendet wird auf der Seite dieser Kopie. Auf den Nostr-Servern bleibt der Zettel liegen.
- Eine unabhängige Sicherheitsprüfung steht noch aus.

Technik, Aufbau und Tests beschreibt die [englische Fassung](README.md#how-it-works). Sicherheitslücke gefunden? Siehe [SECURITY.md](SECURITY.md).

## Lizenz

[MIT](LICENSE): benutzen, verändern, weitergeben, sogar verkaufen, alles ist erlaubt. Nur der Urheberhinweis muss dabeibleiben. Ortsdaten von [GeoNames](https://www.geonames.org) (CC BY 4.0), Schriften Luckiest Guy (Apache 2.0), Barlow und Doto (OFL 1.1).

Pinwall ist ein Hobbyprojekt. Es kostet nichts, kommt ohne Zusagen, so weit das Gesetz es erlaubt, vermittelt keine Geschäfte und verwahrt kein Geld.
