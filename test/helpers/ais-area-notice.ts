/**
 * Builds AIS message 8 area notice sentences (IMO SN.1/Circ.289, DAC 1 FI 22)
 * from their bit fields, so tests can cover header and geometry edge cases
 * that no captured sentence contains.
 *
 * Example: an area notice with linkage ID 7 and one point sub-area
 *   imoAreaNotice({ linkId: 7, subareas: [circle(-70.5, 40, 0)] })
 *   -> '!AIVDM,1,1,,A,803Ovrh0EP...,2*hh'
 */

// [value, width in bits]; negative values are written as two's complement
export type BitField = [number, number]

const IMO_POSITION_SCALE = 60000 // 1/1000 minute
const IMO_SUBAREA_BITS = 87
export const NOT_AVAILABLE_LON = 181

function bitString(fields: BitField[]): string {
  return fields
    .map(([value, width]) =>
      (value < 0 ? 2 ** width + value : value).toString(2).padStart(width, '0')
    )
    .join('')
}

/**
 * Armors bit fields into a single-fragment !AIVDM sentence.
 * Input:  [[8, 6], ...] (message type 8 first)
 * Output: '!AIVDM,1,1,,A,8...,<fill bits>*<checksum>'
 */
export function aivdm(fields: BitField[]): string {
  let bits = bitString(fields)
  const fill = (6 - (bits.length % 6)) % 6
  bits += '0'.repeat(fill)
  let payload = ''
  for (let i = 0; i < bits.length; i += 6) {
    const sixBits = parseInt(bits.slice(i, i + 6), 2)
    payload += String.fromCharCode(sixBits < 40 ? sixBits + 48 : sixBits + 56)
  }
  const body = `AIVDM,1,1,,A,${payload},${fill}`
  let checksum = 0
  for (const char of body) {
    checksum ^= char.charCodeAt(0)
  }
  return `!${body}*${checksum.toString(16).toUpperCase().padStart(2, '0')}`
}

/** Prefixes a sentence with a tag block carrying the receive time. */
export function receivedAt(iso: string, sentence: string): string {
  return `\\c:${Date.parse(iso) / 1000}*00\\${sentence}`
}

export function binaryBroadcastHeader(
  mmsi: number,
  dac: number,
  fid: number
): BitField[] {
  return [
    [8, 6], // message type
    [0, 2], // repeat indicator
    [mmsi, 30],
    [0, 2], // spare
    [dac, 10],
    [fid, 6]
  ]
}

export interface NoticeHeader {
  mmsi?: number
  linkId?: number
  type?: number
  month?: number
  day?: number
  hour?: number
  minute?: number
  duration?: number
}

export function noticeHeader({
  linkId = 1,
  type = 1,
  month = 3,
  day = 20,
  hour = 16,
  minute = 6,
  duration = 1440
}: NoticeHeader): BitField[] {
  return [
    [linkId, 10],
    [type, 7],
    [month, 4],
    [day, 5],
    [hour, 5],
    [minute, 6],
    [duration, 18]
  ]
}

export function imoAreaNotice(
  header: NoticeHeader & { subareas?: BitField[][] }
): string {
  return aivdm([
    ...binaryBroadcastHeader(header.mmsi ?? 3669739, 1, 22),
    ...noticeHeader(header),
    ...(header.subareas ?? []).flat()
  ])
}

const position = (lon: number, lat: number): BitField[] => [
  [Math.round(lon * IMO_POSITION_SCALE), 25],
  [Math.round(lat * IMO_POSITION_SCALE), 24]
]

function padded(fields: BitField[]): BitField[] {
  const used = fields.reduce((sum, [, width]) => sum + width, 0)
  return used < IMO_SUBAREA_BITS
    ? [...fields, [0, IMO_SUBAREA_BITS - used]]
    : fields
}

/** Circle sub-area; radius 0 is a point. Radius in metres, scale factor 1. */
export function circle(lon: number, lat: number, radius: number): BitField[] {
  return padded([[0, 3], [0, 2], ...position(lon, lat), [0, 3], [radius, 12]])
}

/** Rectangle sub-area from its south west corner; sides in metres. */
export function rectangle(
  lon: number,
  lat: number,
  east: number,
  north: number,
  orientation: number
): BitField[] {
  return padded([
    [1, 3],
    [0, 2],
    ...position(lon, lat),
    [0, 3],
    [east, 8],
    [north, 8],
    [orientation, 9]
  ])
}

/** Sub-area with a shape code reserved for future use (6 or 7). */
export const reservedShape: BitField[] = padded([[6, 3]])

export function sector(
  lon: number,
  lat: number,
  radius: number,
  left: number,
  right: number
): BitField[] {
  return padded([
    [2, 3],
    [0, 2],
    ...position(lon, lat),
    [0, 3],
    [radius, 12],
    [left, 9],
    [right, 9]
  ])
}

/** Polyline or polygon points, [bearing degrees, distance metres] each. */
export function relativePoints(
  shape: 'polyline' | 'polygon',
  points: Array<[number, number]>
): BitField[] {
  return padded([
    [shape === 'polyline' ? 3 : 4, 3],
    [0, 2],
    ...points.flatMap(([bearing, distance]): BitField[] => [
      [bearing * 2, 10],
      [distance, 10]
    ])
  ])
}

/** A sub-area slot with every bit cleared, as some stations pad messages. */
export const zeroFilled: BitField[] = [[0, IMO_SUBAREA_BITS]]
