import { encodeGeohash } from './geo'
import type { Lang } from './i18n'
import type { Category, Ride } from './pins'

/** The number is the secret key. It is public and worth nothing. */
export const PEOPLE = {
  nadine: 1,
  tarek: 2,
  grandpa: 3,
  lina: 4,
  jonas: 5,
  meike: 6,
  sven: 7,
  ayse: 8,
  thermal: 9,
  cloud: 10,
} as const
export type Who = keyof typeof PEOPLE

export interface DemoZap {
  from: Who
  sats: number
  comment: string
}

export interface DemoNote {
  who: Who
  board: string
  /** Age when the demo starts. */
  minutes: number
  category: Category
  text: string
  price?: number
  ride?: Ride
  answers?: { who: Who; text: string; zap?: DemoZap }[]
  zaps?: DemoZap[]
}

export interface DemoContent {
  names: Record<Who, string>
  /** Slug of the board that links in the demo point to. */
  home: string
  boards: string[]
  places: Record<string, string>
  notes: DemoNote[]
  /** Replies to notes the visitor pins, by category. */
  replies: Record<Category, [Who, string]>
  privately: { seek: [Who, string]; other: [Who, string] }
}

function nextSaturday(hour: number, minute: number): number {
  const d = new Date()
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7))
  d.setHours(hour, minute, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

const german = (): DemoContent => ({
  names: {
    nadine: 'Nadine',
    tarek: 'Tarek',
    grandpa: 'Opa Heinz',
    lina: 'Lina',
    jonas: 'Jonas',
    meike: 'Meike',
    sven: 'Sven',
    ayse: 'Ayşe',
    thermal: 'Thermik-Toni',
    cloud: 'Wolke7',
  },
  home: 'erbach-he',
  boards: ['erbach-he', 'weserstadion', 'gleitschirmverein'],
  places: {
    'erbach-he': encodeGeohash({ lat: 49.661, lon: 8.994 }, 5),
    weserstadion: encodeGeohash({ lat: 53.0664, lon: 8.8376 }, 5),
  },
  notes: [
    {
      who: 'nadine',
      board: 'erbach-he',
      minutes: 14,
      category: 'offer',
      price: 2000,
      text: 'Bohrmaschine zu verleihen, Schlagbohrer mit Koffer. Abholen in der Nähe vom Marktplatz, gern übers ganze Wochenende.',
      answers: [
        { who: 'tarek', text: 'Perfekt, ich brauche sie Samstag für zwei Regale. Passt 10 Uhr?' },
        { who: 'nadine', text: 'Passt. Die Adresse schicke ich dir privat.' },
      ],
      zaps: [{ from: 'tarek', sats: 2100, comment: 'Regale hängen. Danke!' }],
    },
    {
      who: 'lina',
      board: 'erbach-he',
      minutes: 47,
      category: 'seek',
      price: 5000,
      text: 'Wer hilft mir am Samstag, eine Waschmaschine in den zweiten Stock zu tragen? Kuchen gibt es obendrauf.',
      answers: [{ who: 'grandpa', text: 'Mein Enkel hat eine Sackkarre, ich frag ihn.' }],
    },
    {
      who: 'grandpa',
      board: 'erbach-he',
      minutes: 130,
      category: 'offer',
      text: 'Zu verschenken: Drei Kisten Äpfel stehen vor dem Gartentor. Einfach mitnehmen, Kisten bitte zurückstellen.',
      zaps: [
        { from: 'lina', sats: 500, comment: 'Der Kuchen ist gerettet' },
        { from: 'nadine', sats: 210, comment: '' },
      ],
    },
    {
      who: 'tarek',
      board: 'erbach-he',
      minutes: 300,
      category: 'ride',
      ride: { from: 'Erbach', to: 'Darmstadt Hbf', at: nextSaturday(8, 15) },
      text: 'Habe zwei Plätze frei. Rückfahrt gegen 17 Uhr.',
    },
    {
      who: 'nadine',
      board: 'erbach-he',
      minutes: 520,
      category: 'offer',
      text: 'Kinderfahrrad, 16 Zoll, natürlich lila. Frisch geputzt, neue Bremsen. 30 €.',
    },
    {
      who: 'lina',
      board: 'erbach-he',
      minutes: 1500,
      category: 'misc',
      text: 'Schlüsselbund mit rotem Band im Stadtpark gefunden. Ich habe ihn beim Bäcker am Eck abgegeben.',
      zaps: [{ from: 'grandpa', sats: 1000, comment: 'Das war meiner!' }],
    },
    {
      who: 'jonas',
      board: 'weserstadion',
      minutes: 25,
      category: 'ride',
      price: 8000,
      ride: { from: 'Verden', to: 'Weserstadion', at: nextSaturday(13, 30) },
      text: 'Ich will zum Spiel und suche einen Platz im Auto. Bin allein und ohne Gepäck.',
      answers: [
        {
          who: 'meike',
          text: 'Ich fahre um halb zwei am Bahnhof Verden los. Platz ist frei.',
          zap: { from: 'jonas', sats: 8000, comment: 'Danke fürs Mitnehmen!' },
        },
        { who: 'jonas', text: 'Ich stehe da, grün-weißer Schal.' },
      ],
    },
    {
      who: 'sven',
      board: 'weserstadion',
      minutes: 52,
      category: 'offer',
      text: 'Mein Bruder ist krank, seine Karte ist übrig. Zum Originalpreis, Übergabe direkt vor dem Stadion.',
      answers: [{ who: 'jonas', text: 'Nehme ich! Bin um drei am Osterdeich.' }],
      zaps: [{ from: 'jonas', sats: 38000, comment: 'Karte ist da, danke!' }],
    },
    {
      who: 'ayse',
      board: 'weserstadion',
      minutes: 75,
      category: 'misc',
      text: 'Am Osterdeich ist schon alles zugeparkt. Nehmt lieber die Straßenbahn.',
      zaps: [{ from: 'meike', sats: 210, comment: '' }],
    },
    {
      who: 'meike',
      board: 'weserstadion',
      minutes: 200,
      category: 'misc',
      text: 'Nach dem Spiel Treffen am Fähranleger. Wer kommt mit?',
    },
    {
      who: 'thermal',
      board: 'gleitschirmverein',
      minutes: 6,
      category: 'ride',
      text: 'Stehe am Landeplatz. Fährt noch jemand hoch?',
      answers: [
        {
          who: 'cloud',
          text: 'Bin in zehn Minuten da, habe drei Plätze.',
          zap: { from: 'thermal', sats: 1000, comment: 'Shuttle-Danke' },
        },
      ],
    },
    {
      who: 'cloud',
      board: 'gleitschirmverein',
      minutes: 38,
      category: 'misc',
      text: 'Startplatz West: 12 km/h, schön gleichmäßig. Sieht nach einem langen Nachmittag aus.',
    },
    {
      who: 'ayse',
      board: 'gleitschirmverein',
      minutes: 95,
      category: 'seek',
      text: 'Bin Gastfliegerin und zum ersten Mal hier. Kann mich jemand am Start einweisen?',
      answers: [{ who: 'thermal', text: 'Klar, sprich mich oben an. Roter Schirm.' }],
    },
    {
      who: 'cloud',
      board: 'gleitschirmverein',
      minutes: 190,
      category: 'offer',
      text: 'Gurtzeug Größe M abzugeben, zwei Jahre alt, Rettung frisch gepackt.',
    },
  ],
  replies: {
    offer: ['tarek', 'Super, genau das brauche ich. Wann kann ich vorbeikommen?'],
    seek: ['nadine', 'Habe ich da! Komm einfach vorbei, die Adresse schicke ich dir privat.'],
    ride: ['meike', 'Ich fahre die Strecke und habe einen Platz frei.'],
    misc: ['grandpa', 'Gut zu wissen, danke!'],
  },
  privately: {
    seek: ['nadine', 'Hier die Adresse: Gartenweg 7, zweite Klingel. Bis gleich!'],
    other: ['tarek', 'Schreib mir kurz, wann es dir passt.'],
  },
})

const english = (): DemoContent => ({
  names: {
    nadine: 'Nadine',
    tarek: 'Tarek',
    grandpa: 'Grandpa Joe',
    lina: 'Lina',
    jonas: 'Jonas',
    meike: 'Maya',
    sven: 'Sven',
    ayse: 'Ayşe',
    thermal: 'Thermal Tony',
    cloud: 'Cloud9',
  },
  home: 'harrogate',
  boards: ['harrogate', 'city-stadium', 'paragliding-club'],
  places: { harrogate: encodeGeohash({ lat: 53.9908, lon: -1.5373 }, 5) },
  notes: [
    {
      who: 'nadine',
      board: 'harrogate',
      minutes: 14,
      category: 'offer',
      price: 2000,
      text: 'Power drill to lend, hammer action, with case. Pick it up near the market square and keep it all weekend.',
      answers: [
        { who: 'tarek', text: 'Perfect, I need it on Saturday for two shelves. Is 10 o’clock all right?' },
        { who: 'nadine', text: 'Fine. I’ll send you the address privately.' },
      ],
      zaps: [{ from: 'tarek', sats: 2100, comment: 'Shelves are up. Thank you!' }],
    },
    {
      who: 'lina',
      board: 'harrogate',
      minutes: 47,
      category: 'seek',
      price: 5000,
      text: 'Who can help me carry a washing machine up to the second floor on Saturday? There will be cake as well.',
      answers: [{ who: 'grandpa', text: 'My grandson has a sack truck, I’ll ask him.' }],
    },
    {
      who: 'grandpa',
      board: 'harrogate',
      minutes: 130,
      category: 'offer',
      text: 'Free to a good home: three crates of apples by the garden gate. Help yourself and please leave the crates.',
      zaps: [
        { from: 'lina', sats: 500, comment: 'That saves the cake' },
        { from: 'nadine', sats: 210, comment: '' },
      ],
    },
    {
      who: 'tarek',
      board: 'harrogate',
      minutes: 300,
      category: 'ride',
      ride: { from: 'Harrogate', to: 'Leeds station', at: nextSaturday(8, 15) },
      text: 'Two seats free. Heading back around five.',
    },
    {
      who: 'nadine',
      board: 'harrogate',
      minutes: 520,
      category: 'offer',
      text: 'Kids’ bike, 16 inch, purple of course. Freshly cleaned, new brakes. £25.',
    },
    {
      who: 'lina',
      board: 'harrogate',
      minutes: 1500,
      category: 'misc',
      text: 'Found a bunch of keys with a red ribbon in the park. I left it at the bakery on the corner.',
      zaps: [{ from: 'grandpa', sats: 1000, comment: 'Those were mine!' }],
    },
    {
      who: 'jonas',
      board: 'city-stadium',
      minutes: 25,
      category: 'ride',
      price: 8000,
      ride: { from: 'Harrogate', to: 'City Stadium', at: nextSaturday(13, 30) },
      text: 'Going to the match and looking for a seat in a car. Just me, no luggage.',
      answers: [
        {
          who: 'meike',
          text: 'I’m leaving from the station at half past one. There is a seat for you.',
          zap: { from: 'jonas', sats: 8000, comment: 'Thanks for the lift!' },
        },
        { who: 'jonas', text: 'I’ll be there, green and white scarf.' },
      ],
    },
    {
      who: 'sven',
      board: 'city-stadium',
      minutes: 52,
      category: 'offer',
      text: 'My brother is ill, so his ticket is going spare. Face value, handed over right outside the ground.',
      answers: [{ who: 'jonas', text: 'I’ll take it! I’m at the main gate at three.' }],
      zaps: [{ from: 'jonas', sats: 38000, comment: 'Got the ticket, thanks!' }],
    },
    {
      who: 'ayse',
      board: 'city-stadium',
      minutes: 75,
      category: 'misc',
      text: 'No parking left near the river. Better take the tram.',
      zaps: [{ from: 'meike', sats: 210, comment: '' }],
    },
    {
      who: 'meike',
      board: 'city-stadium',
      minutes: 200,
      category: 'misc',
      text: 'Meeting at the landing stage after the match. Who is coming?',
    },
    {
      who: 'thermal',
      board: 'paragliding-club',
      minutes: 6,
      category: 'ride',
      text: 'I’m at the landing field. Is anybody still driving up?',
      answers: [
        {
          who: 'cloud',
          text: 'There in ten minutes, three seats free.',
          zap: { from: 'thermal', sats: 1000, comment: 'Shuttle thanks' },
        },
      ],
    },
    {
      who: 'cloud',
      board: 'paragliding-club',
      minutes: 38,
      category: 'misc',
      text: 'West launch: 12 km/h, nice and steady. Looks like a long afternoon.',
    },
    {
      who: 'ayse',
      board: 'paragliding-club',
      minutes: 95,
      category: 'seek',
      text: 'Visiting pilot, first time here. Could somebody brief me at the launch?',
      answers: [{ who: 'thermal', text: 'Sure, find me at the top. Red wing.' }],
    },
    {
      who: 'cloud',
      board: 'paragliding-club',
      minutes: 190,
      category: 'offer',
      text: 'Harness size M for sale, two years old, reserve freshly packed.',
    },
  ],
  replies: {
    offer: ['tarek', 'Great, just what I need. When can I come round?'],
    seek: ['nadine', 'I have one! Just come over, I’ll send you the address privately.'],
    ride: ['meike', 'I’m driving that way and have a seat free.'],
    misc: ['grandpa', 'Good to know, thanks!'],
  },
  privately: {
    seek: ['nadine', 'Here is the address: 7 Garden Lane, second bell. See you soon!'],
    other: ['tarek', 'Drop me a line when it suits you.'],
  },
})

export const demoContent = (lang: Lang): DemoContent => (lang === 'de' ? german() : english())
/** First board of the demo. */
export const demoHome = (lang: Lang): string => (lang === 'de' ? 'erbach-he' : 'harrogate')
