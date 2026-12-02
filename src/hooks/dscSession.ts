import type { ParserSession } from '../types'

/**
 * The position reported by a $--DSC sentence, remembered so that a following
 * $--DSE expansion sentence can refine it. DSE carries only the fractional
 * minutes of a position, never the absolute coordinates, so it is meaningless
 * without the preceding DSC fix from the same station.
 */
export interface DscPosition {
  context: string
  latitude: number
  longitude: number
}

// A DSC or DSE address field holds the 9-digit MMSI, normally followed by a
// trailing zero: "3380400790" is MMSI 338040079. Anything else cannot name a
// vessel: it would produce a malformed context, or find something other than
// a remembered position.
export function isMmsiField(field: string | undefined): field is string {
  return /^\d{9,10}$/.test(field ?? '')
}

const SESSION_KEY = 'dscPositions'

// A DSE follows the DSC it expands, so the stations heard most recently are
// enough. Without a limit, the position of every station ever heard would be
// kept for as long as the connection lasts.
const MAX_STATIONS = 16

// Keyed by the MMSI of the station that sent the DSC, because that is the
// address its DSE carries. For a distress relay that is the relaying station,
// while `context` names the casualty the position belongs to. A Map keeps the
// stations in the order they were heard (an object would order these numeric
// keys by value).
function positions(session: ParserSession): Map<string, DscPosition> {
  let store = session[SESSION_KEY] as Map<string, DscPosition> | undefined
  if (!store) {
    store = new Map()
    session[SESSION_KEY] = store
  }
  return store
}

export function rememberDscPosition(
  session: ParserSession,
  mmsi: string,
  position: DscPosition
): void {
  const store = positions(session)
  // A station heard again becomes the most recent one
  store.delete(mmsi)
  store.set(mmsi, position)
  if (store.size > MAX_STATIONS) {
    store.delete(store.keys().next().value as string)
  }
}

export function forgetDscPosition(session: ParserSession, mmsi: string): void {
  positions(session).delete(mmsi)
}

export function recallDscPosition(
  session: ParserSession,
  mmsi: string
): DscPosition | undefined {
  return positions(session).get(mmsi)
}
