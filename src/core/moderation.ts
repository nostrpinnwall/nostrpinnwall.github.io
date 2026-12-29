import type { Event } from 'nostr-tools'
import { config } from './config'
import { isHex64 } from './keys'

/**
 * Automatic moderation.
 *
 * Reports (NIP-56) hide a note once a share of the people active on the board
 * agrees. The limits keep one person from clearing a small board and make sure
 * that reports still have an effect on a large one.
 *
 * Keys are free, so strangers count half and can only hide a small part of the
 * board. A moderator's report hides a note at once, and an approval (NIP-32
 * label) overrides all other reports.
 */

const SERIOUS = ['illegal', 'nudity', 'malware']
const LIMITS = { serious: [2, 5], other: [3, 10] } as const
const STRANGER = 0.5
/** Largest share of a board that strangers alone can hide. */
const STRANGERS_SHARE = 0.25
const STRANGERS_MINIMUM = 3
const MAX_REPORTERS = 60
const MAX_TARGETS = 1500

export const LABEL_SPACE = 'pinwall.moderation'
export const APPROVED = 'approve'

export type HiddenBy = 'moderator' | 'reports'
export interface Verdict {
  hiddenBy: HiddenBy | null
  reports: number
  reason: string
}
const CLEAR: Verdict = { hiddenBy: null, reports: 0, reason: '' }

/** Number of reports it takes, for a board with this many active people. */
export function needed(active: number, serious: boolean, percent = config.autoHidePercent): number {
  const [min, max] = serious ? LIMITS.serious : LIMITS.other
  return Math.min(max, Math.max(min, Math.ceil((active * percent) / 100)))
}

export interface Board {
  /** Authors of notes and answers on the board. */
  people: Set<string>
  /** Everything that can be reported, with its author. */
  authors: Map<string, string>
}

export class Moderation {
  private readonly reports = new Map<string, Map<string, string>>()
  private readonly rulings = new Map<string, { at: number; hide: boolean; reason: string }>()

  constructor(private readonly isModerator: (pubkey: string) => boolean) {}

  /** A report (kind 1984) or a label (kind 1985). */
  take(e: Event): void {
    const byModerator = this.isModerator(e.pubkey)
    const approval = e.kind === 1985
    if (approval && !(byModerator && e.tags.some((t) => t[0] === 'l' && t[1] === APPROVED && t[2] === LABEL_SPACE)))
      return
    for (const [name, id, reason = 'other'] of e.tags) {
      if (name !== 'e' || !isHex64(id)) continue
      if (byModerator) {
        if ((this.rulings.get(id)?.at ?? 0) <= e.created_at)
          this.rulings.set(id, { at: e.created_at, hide: !approval, reason: approval ? '' : reason })
        continue
      }
      const known = this.reports.get(id)
      if (!known && this.reports.size >= MAX_TARGETS) continue
      const by = known ?? new Map<string, string>()
      if (by.size >= MAX_REPORTERS && !by.has(e.pubkey)) continue
      // One report per person. The more serious reason wins.
      if (!SERIOUS.includes(by.get(e.pubkey) ?? '')) by.set(e.pubkey, reason)
      this.reports.set(id, by)
    }
  }

  /** Verdicts for every note, answer and comment on the board. */
  judge({ people, authors }: Board): Map<string, Verdict> {
    const verdicts = new Map<string, Verdict>()
    const byStrangers: { id: string; weight: number }[] = []
    for (const [id, author] of authors) {
      const ruling = this.rulings.get(id)
      const reports = [...(this.reports.get(id) ?? [])].filter(([who]) => who !== author)
      const reason = reports.find(([, r]) => SERIOUS.includes(r))?.[1] ?? reports[0]?.[1] ?? ''
      if (ruling) {
        verdicts.set(id, { hiddenBy: ruling.hide ? 'moderator' : null, reports: reports.length, reason: ruling.reason })
        continue
      }
      if (!reports.length) continue
      const weigh = (list: typeof reports, stranger: number) =>
        list.reduce((sum, [who]) => sum + (people.has(who) ? 1 : stranger), 0)
      const serious = reports.filter(([, r]) => SERIOUS.includes(r))
      const enough = (stranger: number) =>
        config.autoHidePercent > 0 &&
        (weigh(serious, stranger) >= needed(people.size, true) ||
          weigh(reports, stranger) >= needed(people.size, false))
      const hidden = enough(STRANGER)
      verdicts.set(id, { hiddenBy: hidden ? 'reports' : null, reports: reports.length, reason })
      if (hidden && !enough(0)) byStrangers.push({ id, weight: weigh(reports, STRANGER) })
    }
    // Many reports from fresh keys are probably an attack, so only the most reported notes stay hidden.
    const allowed = Math.max(STRANGERS_MINIMUM, Math.floor(authors.size * STRANGERS_SHARE))
    for (const { id } of byStrangers.sort((a, b) => b.weight - a.weight).slice(allowed)) {
      verdicts.set(id, { ...verdicts.get(id)!, hiddenBy: null })
    }
    return verdicts
  }

  static readonly clear = CLEAR
}
