/**
 * Invisible characters that reverse text, hide the target of a link or fake a
 * name. Joiners (U+200C, U+200D) stay: emoji and some scripts need them.
 */
const INVISIBLE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g
/** More than three combining marks per letter are used to cover neighbouring text. */
const TOWER = /(\p{M}{3})\p{M}+/gu

export const clean = (text: string): string => text.replace(INVISIBLE, '').replace(TOWER, '$1')

export class SecretError extends Error {
  constructor() {
    super('secret')
  }
}

/** Refuses text with a secret key or a wallet link. Once published, it could not be taken back. */
export const holdsSecret = (text: string): boolean =>
  /nsec1[02-9ac-hj-np-z]{20}/i.test(text) || /walletconnect:[^\s]*secret=/i.test(text)

export function guardSecret(...texts: (string | undefined)[]): void {
  if (texts.some((t) => t && holdsSecret(t))) throw new SecretError()
}

/**
 * Phone numbers, email addresses and IBANs. Links are matched first and left
 * alone, because an @ inside an address is no email.
 */
const CONTACT = new RegExp(
  [
    'https?:\\/\\/\\S+',
    '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)*\\.[a-z]{2,}',
    '\\b[A-Z]{2}\\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\\b',
    '(?<![\\w.,:/-])(?:\\+|00)\\d(?:[ ()/.-]{0,2}\\d){7,14}(?!\\w)',
    '(?<![\\w.,:/-])\\(?0\\d{2,4}\\)?[ /-]?\\d(?:[ /-]?\\d){4,9}(?!\\w)',
    '(?<![\\w.,:/-])\\(?\\d{3}\\)?[ .-]\\d{3}[ .-]\\d{4}(?!\\w)',
  ].join('|'),
  'gi',
)
const isLink = (text: string): boolean => /^https?:/i.test(text)

export const holdsContact = (text: string): boolean => [...text.matchAll(CONTACT)].some(([m]) => !isLink(m))
export const maskContacts = (text: string): string => text.replace(CONTACT, (m) => (isLink(m) ? m : '•••'))

export class ContactError extends Error {
  constructor() {
    super('contact')
  }
}

const LOOKALIKE: Record<string, string> = {
  а: 'a',
  α: 'a',
  в: 'b',
  с: 'c',
  ԁ: 'd',
  е: 'e',
  ё: 'e',
  ε: 'e',
  н: 'h',
  і: 'i',
  ї: 'i',
  ι: 'i',
  ı: 'i',
  ј: 'j',
  к: 'k',
  κ: 'k',
  м: 'm',
  о: 'o',
  ο: 'o',
  σ: 'o',
  р: 'p',
  ρ: 'p',
  ѕ: 's',
  т: 't',
  τ: 't',
  υ: 'u',
  ν: 'v',
  ѡ: 'w',
  х: 'x',
  χ: 'x',
  у: 'y',
  '0': 'o',
  '1': 'i',
  l: 'i',
  '3': 'e',
  '5': 's',
}
/** Names that look alike have the same skeleton. */
export const skeleton = (name: string): string =>
  [
    ...name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, ''),
  ]
    .map((c) => LOOKALIKE[c] ?? c)
    .join('')
