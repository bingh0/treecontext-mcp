/**
 * How a moment the journal last heard from a run is said (D529, D643): the
 * packet, the status and the read of a run say it one way.
 */
import { isoMoment, onCalendar } from './packet-limit.js'

const p2 = (n: number): string => String(n).padStart(2, '0')

/** A moment as the packet says it: the local time of day, with the date
 *  when it is not today (choice 2: a run stuck for days must not read as
 *  heard from this morning). */
export function heardAt(t: number, nowSec: number): string {
  if (!onCalendar(t)) return isoMoment(t)
  const d = new Date(t * 1000)
  const now = new Date(nowSec * 1000)
  const time = `${p2(d.getHours())}:${p2(d.getMinutes())}`
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  return same ? time : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${time}`
}

