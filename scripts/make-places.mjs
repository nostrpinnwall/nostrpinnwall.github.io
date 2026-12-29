// Builds the lists of places from GeoNames data (npm package all-the-cities).
//   public/places.json     Germany, Austria, Switzerland, Liechtenstein, Luxembourg
//   public/places-en.json  United Kingdom, Ireland, United States, Canada, Australia, New Zealand
// Every place gets a tag that is unique across both lists. Tags are what notes on
// Nostr refer to, so a tag must never change once it is in use.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const cities = createRequire(import.meta.url)('all-the-cities')
const target = (name) => new URL(`../public/${name}`, import.meta.url)

const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const DE = {
  '01': ['bw', 'Baden-Württemberg'],
  '02': ['by', 'Bayern'],
  '03': ['hb', 'Bremen'],
  '04': ['hh', 'Hamburg'],
  '05': ['he', 'Hessen'],
  '06': ['ni', 'Niedersachsen'],
  '07': ['nw', 'Nordrhein-Westfalen'],
  '08': ['rp', 'Rheinland-Pfalz'],
  '09': ['sl', 'Saarland'],
  10: ['sh', 'Schleswig-Holstein'],
  11: ['bb', 'Brandenburg'],
  12: ['mv', 'Mecklenburg-Vorpommern'],
  13: ['sn', 'Sachsen'],
  14: ['st', 'Sachsen-Anhalt'],
  15: ['th', 'Thüringen'],
  16: ['be', 'Berlin'],
}
const AT = {
  '01': ['at-b', 'Burgenland'],
  '02': ['at-k', 'Kärnten'],
  '03': ['at-n', 'Niederösterreich'],
  '04': ['at-o', 'Oberösterreich'],
  '05': ['at-s', 'Salzburg'],
  '06': ['at-st', 'Steiermark'],
  '07': ['at-t', 'Tirol'],
  '08': ['at-v', 'Vorarlberg'],
  '09': ['at-w', 'Wien'],
}
const GB = {
  ENG: ['eng', 'England'],
  SCT: ['sct', 'Scotland'],
  WLS: ['wls', 'Wales'],
  NIR: ['nir', 'Northern Ireland'],
}
const CA = {
  '01': ['ab', 'Alberta'],
  '02': ['bc', 'British Columbia'],
  '03': ['mb', 'Manitoba'],
  '04': ['nb', 'New Brunswick'],
  '05': ['nl', 'Newfoundland and Labrador'],
  '07': ['ns', 'Nova Scotia'],
  '08': ['on', 'Ontario'],
  '09': ['pe', 'Prince Edward Island'],
  10: ['qc', 'Quebec'],
  11: ['sk', 'Saskatchewan'],
  12: ['yt', 'Yukon'],
  13: ['nt', 'Northwest Territories'],
  14: ['nu', 'Nunavut'],
}
const AU = {
  '01': ['au-act', 'Australian Capital Territory'],
  '02': ['au-nsw', 'New South Wales'],
  '03': ['au-nt', 'Northern Territory'],
  '04': ['au-qld', 'Queensland'],
  '05': ['au-sa', 'South Australia'],
  '06': ['au-tas', 'Tasmania'],
  '07': ['au-vic', 'Victoria'],
  '08': ['au-wa', 'Western Australia'],
}
const STATES =
  'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'
const US = Object.fromEntries(STATES.split(',').map((x) => [x.slice(0, 2), [x.slice(0, 2).toLowerCase(), x.slice(3)]]))
const REGIONS = { DE, AT, GB, CA, AU, US }
const COUNTRIES = { IE: ['ie', 'Ireland'], NZ: ['nz', 'New Zealand'] }

const LOCAL_NAMES = {
  Munich: 'München',
  Nuremberg: 'Nürnberg',
  Hanover: 'Hannover',
  Vienna: 'Wien',
  Genève: 'Genf',
  Lucerne: 'Luzern',
  Luxembourg: 'Luxemburg',
  Cologne: 'Köln',
  Brunswick: 'Braunschweig',
}

/** `taken` holds the plain names other lists already use. */
function build({ countries, minimum = 0, taken = new Set(), rename = {} }) {
  const regions = []
  const index = new Map()
  const regionOf = (city) => {
    const [code, name] = REGIONS[city.country]?.[city.adminCode] ??
      COUNTRIES[city.country] ?? [
        `${city.country}-${city.adminCode}`.toLowerCase(),
        `${city.adminCode}, ${city.country}`,
      ]
    if (!index.has(code)) {
      index.set(code, regions.length)
      regions.push([code, name])
    }
    return index.get(code)
  }
  const found = cities
    .filter((city) => countries.includes(city.country) && city.population >= minimum)
    .map((city) => ({
      name: rename[city.name] ?? city.name,
      region: regionOf(city),
      lat: city.loc.coordinates[1],
      lon: city.loc.coordinates[0],
      size: city.population,
    }))
    .sort((a, b) => b.size - a.size)

  const count = new Map()
  for (const { name } of found) count.set(slugify(name), (count.get(slugify(name)) ?? 0) + 1)
  const used = new Set()
  const rows = []
  for (const place of found) {
    const base = slugify(place.name)
    if (!base) continue
    const shared = count.get(base) > 1 || taken.has(base)
    const region = regions[place.region][0]
    let slug = shared ? `${base}-${region}` : base
    // The same name twice in one region: the larger place keeps the shorter tag.
    for (let n = 2; used.has(slug) || (shared && taken.has(slug)); n++) slug = `${base}-${region}-${n}`
    used.add(slug)
    rows.push([
      place.name,
      place.region,
      +place.lat.toFixed(3),
      +place.lon.toFixed(3),
      Math.round(place.size / 100),
      slug,
    ])
  }
  return { regions, rows }
}

/** Refuses to write a list that would drop a tag people may already use. */
function save(name, list) {
  const tags = new Set(list.rows.map((row) => row[5]))
  const lost = existsSync(target(name))
    ? JSON.parse(readFileSync(target(name), 'utf8')).rows.filter((row) => !tags.has(row[5]))
    : []
  if (lost.length) throw new Error(`${name}: ${lost.length} tags would disappear, for example ${lost[0][5]}`)
  writeFileSync(target(name), JSON.stringify(list))
}

const german = build({ countries: ['DE', 'AT', 'CH', 'LI', 'LU'], rename: LOCAL_NAMES })
save('places.json', german)

const taken = new Set(german.rows.flatMap(([name, , , , , slug]) => [slugify(name), slug]))
const english = build({ countries: ['GB', 'IE', 'US', 'CA', 'AU', 'NZ'], minimum: 5000, taken })
save('places-en.json', english)

const all = [...german.rows, ...english.rows].map((row) => row[5])
if (new Set(all).size !== all.length) throw new Error('a tag is used twice')
console.log(`${german.rows.length} places in places.json, ${english.rows.length} in places-en.json`)
