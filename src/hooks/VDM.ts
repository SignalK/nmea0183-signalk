/**
 * Copyright 2016 Signal K and Fabian Tollenaar <fabian@signalk.org>.
 *
 * Licensed under the Apache License, Version 2.0 (the 'License');
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an 'AS IS' BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as utils from '@signalk/nmea0183-utilities'
import * as schema from '@signalk/signalk-schema'
import { AisDecode } from 'ggencoder'
import type {
  Delta,
  DeltaValue,
  HookFn,
  ParserInput,
  ParserSession
} from '../types'

type NumericInput = number | string
const knotsToMs = (v: NumericInput): number =>
  parseFloat(utils.transform(v, 'knots', 'ms').toFixed(2))
const degToRad = (v: NumericInput): number => utils.transform(v, 'deg', 'rad')
const cToK = (v: NumericInput): number =>
  parseFloat(utils.transform(v, 'c', 'k').toFixed(2))
const percentToRatio = (v: number): number => v / 100
const perMilleToRatio = (v: number): number => v / 1000

const stateMapping: Record<number, string> = {
  0: 'motoring',
  1: 'anchored',
  2: 'not under command',
  3: 'restricted manouverability',
  4: 'constrained by draft',
  5: 'moored',
  6: 'aground',
  7: 'fishing',
  8: 'sailing',
  9: 'hazardous material high speed',
  10: 'hazardous material wing in ground',
  14: 'ais-sart',
  15: 'default'
}

const msgTypeToTransmitterClass: Record<number, string> = {
  1: 'A',
  2: 'A',
  3: 'A',
  4: 'BASE',
  5: 'A',
  18: 'B',
  19: 'B',
  21: 'ATON'
}

// AIS Base Stations (type 4) aren't vessels — they are fixed shore-based
// stations that broadcast position + UTC time. The Signal K schema has no
// context for them, so use the one n2k-signalk uses for the same report
// (PGN 129793). `atons.` would have consumers treat them as aids to navigation.
const msgTypeToPrefix: Record<number, string> = {
  1: 'vessels.',
  2: 'vessels.',
  3: 'vessels.',
  4: 'shore.basestations.',
  5: 'vessels.',
  9: 'aircraft.',
  18: 'vessels.',
  19: 'vessels.',
  21: 'atons.',
  24: 'vessels.'
}

// ITU-R M.585 numbers SART, MOB and EPIRB devices 97xxxxxxx; Signal K keeps
// them under `sar` rather than `vessels`.
const SAR_MMSI = /^97\d{7}$/

const BASE_STATION_REPORT = 4
const UTC_DATE_RESPONSE = 11

// ITU-R M.585 numbers coast stations 00MIDxxxx.
const COAST_STATION_MMSI = /^00\d{7}$/

// A UTC/date response has the layout of a base station report, but ships send
// it too, so only the MMSI tells which kind of station it came from.
const effectiveMsgType = (aistype: number, mmsi: unknown): number =>
  aistype === UTC_DATE_RESPONSE && COAST_STATION_MMSI.test(String(mmsi))
    ? BASE_STATION_REPORT
    : aistype

const specialManeuverMapping: Record<number, string> = {
  0: 'not available',
  1: 'not engaged',
  2: 'engaged',
  3: 'reserved'
}

const beaufortScale: Record<number, string> = {
  0: 'calm, 0-0.2 m/s',
  1: 'light air, 0.3-1.5 m/s',
  2: 'light breeze, 1.6-3.3 m/s',
  3: 'gentle breeze, 3.4-5.4 m/s',
  4: 'moderate breeze, 5.5-7.9 m/s',
  5: 'fresh breeze, 8-10.7 m/s',
  6: 'strong breeze, 10.8-13.8 m/s',
  7: 'high wind, 13.9-17.1 m/s',
  8: 'gale, 17.2-20.7 m/s',
  9: 'strong gale, 20.8-24.4 m/s',
  10: 'storm, 24.5-28.4 m/s',
  11: 'violent storm, 28.5-32.6 m/s',
  12: 'hurricane-force, ≥ 32.7 m/s',
  13: 'not available',
  14: 'reserved',
  15: 'reserved'
}

const statusTable: Record<number, string> = {
  0: 'steady',
  1: 'decreasing',
  2: 'increasing',
  3: 'not available'
}

const precipitationType: Record<number, string> = {
  0: 'reserved',
  1: 'rain',
  2: 'thunderstorm',
  3: 'freezing rain',
  4: 'mixed/ice',
  5: 'snow',
  6: 'reserved',
  7: 'not available'
}

const iceTable: Record<number, string> = {
  0: 'no',
  1: 'yes',
  2: 'reserved',
  3: 'not available'
}

// AIS type 5 ETA has only month/day/hour/minute (no year). Returns an ISO string
// using the current UTC year, rolling to next year when the date has already
// passed. Returns undefined when any field is missing (non-type-5 messages) or
// set to the AIS "not available" sentinel (month=0, day=0, hour=24, minute=60).
function toDestinationEtaIso(
  etaMo: unknown,
  etaDay: unknown,
  etaHr: unknown,
  etaMin: unknown
): string | undefined {
  const month = Number(etaMo)
  const day = Number(etaDay)
  const hour = Number(etaHr)
  const minute = Number(etaMin)

  if (
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute)
  ) {
    return undefined
  }

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return undefined
  }

  const now = new Date()
  const year = now.getUTCFullYear()
  const currentYearEta = new Date(
    Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  )
  if (currentYearEta.getTime() < now.getTime()) {
    return new Date(
      Date.UTC(year + 1, month - 1, day, hour, minute, 0, 0)
    ).toISOString()
  }
  return currentYearEta.toISOString()
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AisDecodeData = { valid: boolean } & Record<string, any>

// AIS area notices: IMO SN.1/Circ.289 area notice (8/1.22) and USCG
// Geographic Notice (8/367.22). A notice is not a vessel, so it is published
// under its own `areas.` context keyed on the source MMSI and message
// linkage ID, with its geometry as a GeoJSON FeatureCollection in which all
// relative positions are resolved to longitude/latitude.
//
// What consumers of the `notice` value need to know:
// - `end` is `start` plus the duration. It is absent when the duration is
//   undefined, which means the notice is in force until it is cancelled.
//   Both are absent when the notice carries no valid start time.
// - An expired notice stays in the tree, so filter on `end`.
// - `cancelled` is true once the station cancels the notice (notice type 126
//   or duration 0). A cancelled notice has no `start`, `end` or geometry
//   (`geometry` is null), so filter on `cancelled` as well.
// - A notice without a linkage ID (0) is keyed on a hash of its content
//   instead. Such a notice cannot be updated or cancelled: a changed notice
//   shows up as a new one and the old one stays until its `end`.
type LonLat = [number, number]

interface RelativePoint {
  bearing: number
  distance: number
}

// Sub-areas as ggencoder decodes them. `lon` and `lat` are absent when the
// position is not available.
type PositionedSubarea =
  | { shape: 'circle'; lon?: number; lat?: number; radius: number }
  | {
      shape: 'rectangle'
      lon?: number
      lat?: number
      east: number
      north: number
      orientation: number
    }
  | {
      shape: 'sector'
      lon?: number
      lat?: number
      radius: number
      left: number
      right: number
    }
type NoticeSubarea =
  | PositionedSubarea
  | { shape: 'polyline' | 'polygon'; points: RelativePoint[] }
  | { shape: 'text'; text: string }

interface NoticeFeature {
  type: 'Feature'
  geometry: { type: string; coordinates: LonLat | LonLat[] | LonLat[][] }
  properties: Record<string, unknown>
}

interface NoticeHeader {
  linkId: number
  type: number
  month?: number
  day?: number
  hour?: number
  minute?: number
  duration?: number // minutes, absent when undefined
}

const AREA_NOTICE_FID = 22
const NOTICE_TYPE_CANCELLATION = 126

const isAreaNotice = (data: AisDecodeData): boolean =>
  data.aistype === 8 &&
  data.fid === AREA_NOTICE_FID &&
  (data.dac === 1 || data.dac === 367)

const EARTH_RADIUS = 6371008.8
const ARC_STEP = 5 // degrees between vertices when approximating arcs
const toRad = (deg: number): number => (deg * Math.PI) / 180
const toDeg = (rad: number): number => (rad * 180) / Math.PI
// 6 decimals are about 0.1 m, well below the precision of a notice position
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6
const rounded = ([lon, lat]: LonLat): LonLat => [round6(lon), round6(lat)]

// Distances and bearings between notice points are rhumb lines
// (USCG Geographic Notice usage note 14)
function rhumbDestination(
  start: LonLat,
  bearing: number,
  distance: number
): LonLat {
  const delta = distance / EARTH_RADIUS
  const theta = toRad(bearing)
  const phi1 = toRad(start[1])
  const deltaPhi = delta * Math.cos(theta)
  let phi2 = phi1 + deltaPhi
  if (Math.abs(phi2) > Math.PI / 2) {
    phi2 = phi2 > 0 ? Math.PI - phi2 : -Math.PI - phi2
  }
  const deltaPsi = Math.log(
    Math.tan(phi2 / 2 + Math.PI / 4) / Math.tan(phi1 / 2 + Math.PI / 4)
  )
  const q = Math.abs(deltaPsi) > 10e-12 ? deltaPhi / deltaPsi : Math.cos(phi1)
  const lambda2 = toRad(start[0]) + (delta * Math.sin(theta)) / q
  return [((toDeg(lambda2) + 540) % 360) - 180, toDeg(phi2)]
}

// Points on an arc from `from` clockwise to `to` (degrees true)
function arc(center: LonLat, radius: number, from: number, to: number) {
  const sweep = (((to - from) % 360) + 360) % 360 || 360
  const steps = Math.max(1, Math.ceil(sweep / ARC_STEP))
  const points: LonLat[] = []
  for (let i = 0; i <= steps; i++) {
    points.push(rhumbDestination(center, from + (sweep * i) / steps, radius))
  }
  return points
}

// RFC 7946 section 3.1.6: a polygon exterior ring is counterclockwise
function counterclockwise(ring: LonLat[]): LonLat[] {
  let doubleArea = 0
  for (let i = 1; i < ring.length; i++) {
    const [x0, y0] = ring[i - 1]!
    const [x1, y1] = ring[i]!
    doubleArea += x0 * y1 - x1 * y0
  }
  return doubleArea < 0 ? [...ring].reverse() : ring
}

const pointFeature = (
  shape: string,
  position: LonLat,
  properties: Record<string, unknown> = {}
): NoticeFeature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: rounded(position) },
  properties: { shape, ...properties }
})

const shapeFeature = (
  shape: string,
  type: 'LineString' | 'Polygon',
  points: LonLat[],
  properties: Record<string, unknown> = {}
): NoticeFeature => {
  const coordinates = points.map(rounded)
  return {
    type: 'Feature',
    geometry: {
      type,
      coordinates:
        type === 'Polygon' ? [counterclockwise(coordinates)] : coordinates
    },
    properties: { shape, ...properties }
  }
}

function subareaPosition(area: PositionedSubarea): LonLat | undefined {
  if (area.lon === undefined || area.lat === undefined) {
    return undefined
  }
  // Some stations pad a message with sub-areas whose bits are all zero,
  // which decode as a point at 0,0
  if (
    area.shape === 'circle' &&
    area.radius === 0 &&
    area.lon === 0 &&
    area.lat === 0
  ) {
    return undefined
  }
  return [area.lon, area.lat]
}

// The shape of a circle, rectangle or sector, or undefined when it
// collapses to its position: no size, or a bearing out of range (0-359)
function positionedShape(
  area: PositionedSubarea,
  position: LonLat
): NoticeFeature | undefined {
  switch (area.shape) {
    case 'circle': {
      if (area.radius === 0) {
        return undefined
      }
      const ring = arc(position, area.radius, 0, 360)
      ring[ring.length - 1] = ring[0]!
      return shapeFeature('circle', 'Polygon', ring, {
        center: rounded(position),
        radius: area.radius
      })
    }
    case 'rectangle': {
      if (area.orientation >= 360 || (area.east === 0 && area.north === 0)) {
        return undefined
      }
      const properties = {
        east: area.east,
        north: area.north,
        orientation: area.orientation
      }
      const southEast = rhumbDestination(
        position,
        90 + area.orientation,
        area.east
      )
      const northWest = rhumbDestination(position, area.orientation, area.north)
      if (area.east === 0 || area.north === 0) {
        return shapeFeature(
          'rectangle',
          'LineString',
          [position, area.east === 0 ? northWest : southEast],
          properties
        )
      }
      const northEast = rhumbDestination(
        southEast,
        area.orientation,
        area.north
      )
      return shapeFeature(
        'rectangle',
        'Polygon',
        [position, southEast, northEast, northWest, position],
        properties
      )
    }
    case 'sector':
      if (area.radius === 0 || area.left >= 360 || area.right >= 360) {
        return undefined
      }
      return shapeFeature(
        'sector',
        'Polygon',
        [
          position,
          ...arc(position, area.radius, area.left, area.right),
          position
        ],
        { radius: area.radius, left: area.left, right: area.right }
      )
  }
}

function areaNoticeGeometry(subareas: NoticeSubarea[]) {
  const features: NoticeFeature[] = []
  // where the relative points of a following polyline or polygon start
  let anchor: LonLat | undefined
  // the point feature at `anchor`, which a following polyline or polygon
  // replaces as its first vertex
  let anchorFeature: NoticeFeature | undefined
  // consecutive polyline or polygon sub-areas continue the same line
  let run:
    | {
        shape: 'polyline' | 'polygon'
        points: LonLat[]
        replaces?: NoticeFeature
      }
    | undefined

  // A polyline needs 2 vertices and a polygon 3. A shorter one is dropped and
  // the point it starts from stays.
  const closeRun = () => {
    if (!run) {
      return
    }
    const { shape, points, replaces } = run
    run = undefined
    if (points.length < (shape === 'polygon' ? 3 : 2)) {
      return
    }
    if (replaces) {
      features.splice(features.indexOf(replaces), 1)
    }
    features.push(
      shape === 'polygon'
        ? shapeFeature('polygon', 'Polygon', [...points, points[0]!])
        : shapeFeature('polyline', 'LineString', points)
    )
  }

  for (const area of subareas) {
    if (run && run.shape !== area.shape) {
      closeRun()
    }

    switch (area.shape) {
      case 'circle':
      case 'rectangle':
      case 'sector': {
        anchorFeature = undefined
        // without a position, following relative points have nothing to
        // start from
        anchor = subareaPosition(area)
        if (!anchor) {
          break
        }
        const shape = positionedShape(area, anchor)
        if (shape) {
          features.push(shape)
        } else {
          anchorFeature = pointFeature('point', anchor)
          features.push(anchorFeature)
        }
        break
      }
      case 'polyline':
      case 'polygon': {
        if (!run) {
          if (!anchor) {
            break
          }
          run = { shape: area.shape, points: [anchor], replaces: anchorFeature }
          anchorFeature = undefined
        }
        const points = run.points
        for (const { bearing, distance } of area.points) {
          points.push(
            rhumbDestination(points[points.length - 1]!, bearing, distance)
          )
        }
        anchor = points[points.length - 1]
        break
      }
      case 'text':
        // ggencoder joins the text sub-areas into `txt`
        break
    }
  }
  closeRun()

  return { type: 'FeatureCollection', features }
}

// A notice is in force for at most 262142 minutes (182 days), so a start
// more than half a year from the receive time is in no nearby year
const MAX_START_DISTANCE = 183 * 24 * 3600 * 1000

// The notice carries month, day, hour and minute, but no year. Take the year
// that puts the start nearest to the receive time: a notice received in
// January may have started in December, and one received in December may
// start in January.
function noticeStart(
  header: NoticeHeader,
  receiveTime: number
): number | undefined {
  const { month, day, hour, minute } = header
  if (
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined
  ) {
    return undefined
  }
  const receiveYear = new Date(receiveTime).getUTCFullYear()
  let nearest: number | undefined
  for (const year of [receiveYear - 1, receiveYear, receiveYear + 1]) {
    const start: number = Date.UTC(year, month - 1, day, hour, minute)
    // Date.UTC rolls a day the month does not have over into the next
    // month, e.g. 31 February into 3 March
    if (new Date(start).getUTCDate() !== day) {
      continue
    }
    const distance = Math.abs(start - receiveTime)
    if (
      distance <= MAX_START_DISTANCE &&
      (nearest === undefined || distance < Math.abs(nearest - receiveTime))
    ) {
      nearest = start
    }
  }
  return nearest
}

// Bit offset of the message linkage ID, the first notice header field, and
// the length of the header
const NOTICE_HEADER_OFFSET: Record<number, number> = { 1: 56, 367: 62 }
const NOTICE_HEADER_BITS = 55

// ggencoder decodes a notice only when at least one sub-area follows the
// header, yet a station may cancel a notice with the header alone. Read the
// fields a cancellation needs with ggencoder's own bit reader.
function headerOnlyNotice(data: AisDecodeData): NoticeHeader | undefined {
  const offset = NOTICE_HEADER_OFFSET[data.dac]
  if (
    offset === undefined ||
    data.bitarray.length * 6 < offset + NOTICE_HEADER_BITS
  ) {
    return undefined
  }
  return {
    linkId: data.GetInt(offset, 10),
    type: data.GetInt(offset + 10, 7),
    duration: data.GetInt(offset + 37, 18)
  }
}

// 32-bit FNV-1a, enough to tell apart the few notices one station sends
function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function areaNoticeDelta(
  data: AisDecodeData,
  tags: ParserInput['tags']
): Delta | null {
  let header: NoticeHeader | undefined
  if (data.valid) {
    header = {
      linkId: data.linkid,
      type: data.noticetype,
      month: data.month,
      day: data.day,
      hour: data.hour,
      minute: data.minute,
      duration: data.duration
    }
  } else if (data.linkid === undefined) {
    // ggencoder stopped before the header: no sub-area follows it
    header = headerOnlyNotice(data)
  }
  if (!header) {
    return null
  }

  const cancelled =
    header.type === NOTICE_TYPE_CANCELLATION || header.duration === 0
  // a header alone describes no area unless it cancels one
  if (!data.valid && !cancelled) {
    return null
  }
  // without a linkage ID there is no telling which notice is cancelled
  if (cancelled && header.linkId === 0) {
    return null
  }

  const key =
    header.linkId > 0
      ? String(header.linkId)
      : '0-' +
        fnv1a(
          JSON.stringify([
            data.dac,
            data.version,
            data.action,
            header,
            data.subareas
          ])
        )

  const notice: Record<string, unknown> = {
    linkId: header.linkId,
    type: header.type
  }
  const description =
    typeof data.GetNoticeDescription === 'function'
      ? data.GetNoticeDescription()
      : undefined
  if (description) {
    notice.description = description
  }
  if (!cancelled) {
    // the tag block time keeps replayed logs on their recorded dates
    const receiveTime =
      tags.timestamp !== undefined ? Date.parse(tags.timestamp) : Date.now()
    const start = noticeStart(header, receiveTime)
    if (start !== undefined) {
      notice.start = new Date(start).toISOString()
      if (header.duration !== undefined) {
        notice.end = new Date(start + header.duration * 60000).toISOString()
      }
    }
  }
  notice.cancelled = cancelled
  if (typeof data.version === 'number') {
    notice.version = data.version
  }
  if (typeof data.action === 'number') {
    notice.action = data.action === 1 ? 'directive' : 'advisement'
  }
  if (data.txt) {
    notice.text = data.txt
  }
  notice.geometry = cancelled ? null : areaNoticeGeometry(data.subareas)

  return {
    context: `areas.urn:mrn:imo:mmsi:${data.mmsi}:${key}`,
    updates: [
      {
        source: tags.source,
        timestamp: tags.timestamp,
        values: [
          { path: '', value: { mmsi: data.mmsi } },
          { path: 'sensors.ais.designatedAreaCode', value: data.dac },
          { path: 'sensors.ais.functionalId', value: data.fid },
          { path: 'notice', value: notice }
        ]
      }
    ]
  }
}

const VDM: HookFn = function (
  input: ParserInput,
  session: ParserSession
): Delta | null {
  const { sentence, tags } = input
  // AisDecode exposes a large number of optional fields whose types vary per
  // AIS message type; cast to a looser bag so downstream bit-math reads as
  // naturally as it did in JS. Runtime behaviour is identical.
  const data = new AisDecode(sentence, session) as unknown as AisDecodeData
  const values: DeltaValue[] = []

  // ahead of the validity check: ggencoder does not count a header-only
  // cancellation as valid
  if (isAreaNotice(data)) {
    return areaNoticeDelta(data, tags)
  }

  if (data.valid === false) {
    return null
  }

  if (data.mmsi) {
    values.push({
      path: '',
      value: {
        mmsi: data.mmsi
      }
    })
  }

  if (data.shipname) {
    values.push({
      path: '',
      value: {
        name: data.shipname
      }
    })
  }

  // Explicit AIS "not available" values clear earlier readings.
  // Absent fields (e.g. in a static voyage report) must not clear them.
  if (typeof data.sog != 'undefined') {
    values.push({
      path: 'navigation.speedOverGround',
      value: data.sog == 102.3 ? null : utils.transform(data.sog, 'knots', 'ms')
    })
  }

  if (typeof data.cog != 'undefined') {
    values.push({
      path: 'navigation.courseOverGroundTrue',
      value: data.cog == 360 ? null : utils.transform(data.cog, 'deg', 'rad')
    })
  }

  if (typeof data.hdg != 'undefined') {
    values.push({
      path: 'navigation.headingTrue',
      value: data.hdg == 511 ? null : utils.transform(data.hdg, 'deg', 'rad')
    })
  }

  // AIS rate-of-turn (ITU-R M.1371-5, msg types 1/2/3):
  //     0 : not turning
  //     1..126 / -1..-126 : turning right/left, ROT_deg_per_min = sign(rot) * (|rot|/4.733)^2
  //     127 / -127 : turning right/left at >5 deg/30s, no rate available
  //     -128 (0x80) : no turn information
  // ggencoder exposes the raw signed byte in `data.rot`; skip it when the value
  // doesn't carry a usable rate.
  if (
    typeof data.rot !== 'undefined' &&
    data.rot !== -128 &&
    data.rot !== 127 &&
    data.rot !== -127
  ) {
    const rotDegPerMin =
      Math.sign(data.rot) * Math.pow(Math.abs(data.rot) / 4.733, 2)
    values.push({
      path: 'navigation.rateOfTurn',
      value: utils.transform(rotDegPerMin, 'deg', 'rad') / 60
    })
  }

  if (data.length) {
    values.push({
      path: 'design.length',
      value: { overall: data.length }
    })
  }

  if (data.width) {
    values.push({
      path: 'design.beam',
      value: data.width
    })
  }

  if (data.draught) {
    values.push({
      path: 'design.draft',
      value: { current: data.draught }
    })
  }

  if (data.dimA) {
    values.push({
      path: 'sensors.ais.fromBow',
      value: data.dimA
    })
  }

  if (data.dimD && data.width) {
    let fromCenter: number
    if (data.dimD > data.width / 2) {
      fromCenter = (data.dimD - data.width / 2) * -1
    } else {
      fromCenter = data.width / 2 - data.dimD
    }

    values.push({
      path: 'sensors.ais.fromCenter',
      value: fromCenter
    })
  }

  if (typeof data.navstatus !== 'undefined') {
    const state = stateMapping[data.navstatus]
    if (typeof state !== 'undefined') {
      values.push({
        path: 'navigation.state',
        value: state
      })
    }
  }

  if (data.destination) {
    values.push({
      path: 'navigation.destination.commonName',
      value: data.destination
    })
  }

  const etaIso = toDestinationEtaIso(
    data.etaMo,
    data.etaDay,
    data.etaHr,
    data.etaMin
  )
  if (etaIso) {
    values.push({
      path: 'navigation.destination.eta',
      value: etaIso
    })
  }

  if (data.callsign) {
    values.push({
      path: '',
      value: { communication: { callsignVhf: data.callsign } }
    })
  }

  const msgType = effectiveMsgType(data.aistype, data.mmsi)

  if (msgType) {
    const aisClass = msgTypeToTransmitterClass[msgType]
    if (aisClass) {
      values.push({
        path: 'sensors.ais.class',
        value: aisClass
      })
    }
  }

  if (data.imo) {
    values.push({
      path: '',
      value: {
        registrations: {
          imo: `IMO ${data.imo}`
        }
      }
    })
  }

  let contextPrefix = msgTypeToPrefix[msgType] || 'vessels.'
  if (contextPrefix === 'vessels.' && SAR_MMSI.test(String(data.mmsi))) {
    contextPrefix = 'sar.'
  }

  if (data.aidtype) {
    contextPrefix = 'atons.'
    const atonType = schema.getAtonTypeName(data.aidtype)
    if (typeof atonType !== 'undefined') {
      values.push({
        path: 'atonType',
        value: { id: data.aidtype, name: atonType }
      })
    }
    if (typeof data.offpos !== 'undefined') {
      values.push({
        path: 'offPosition',
        value: data.offpos == 1
      })
    }
    if (typeof data.virtual !== 'undefined') {
      values.push({
        path: 'virtual',
        value: data.virtual == 1
      })
    }
  }

  if (data.cargo) {
    const typeName = schema.getAISShipTypeName(data.cargo)
    if (typeof typeName !== 'undefined') {
      values.push({
        path: 'design.aisShipType',
        value: { id: data.cargo, name: typeName }
      })
    }
  }

  if (typeof data.smi !== 'undefined') {
    values.push({
      path: 'navigation.specialManeuver',
      value: specialManeuverMapping[data.smi] ?? null
    })
  }

  if (typeof data.dac !== 'undefined') {
    values.push({
      path: 'sensors.ais.designatedAreaCode',
      value: data.dac
    })
  }

  if (typeof data.fid !== 'undefined') {
    if (data.fid == 31 || data.fid == 11 || data.fid == 33) {
      contextPrefix = 'meteo.'
    }
    values.push({
      path: 'sensors.ais.functionalId',
      value: data.fid
    })
  }

  if (data.lon && data.lat) {
    values.push({
      path: 'navigation.position',
      value: {
        longitude: data.lon,
        latitude: data.lat
      }
    })
  }

  ;[
    ['avgwindspd', 'wind.averageSpeed', knotsToMs],
    ['windgust', 'wind.gust', knotsToMs],
    ['winddir', 'wind.directionTrue', degToRad],
    ['windgustdir', 'wind.gustDirectionTrue', degToRad],
    ['airtemp', 'outside.temperature', cToK],
    ['relhumid', 'outside.relativeHumidity', percentToRatio],
    ['dewpoint', 'outside.dewPointTemperature', cToK],
    ['airpress', 'outside.pressure', (v: number) => v * 100],
    ['waterlevel', 'water.level', (v: number) => v],
    ['signwavewhgt', 'water.waves.significantHeight', (v: number) => v],
    ['waveperiod', 'water.waves.period', (v: number) => v],
    ['wavedir', 'water.waves.directionTrue', degToRad],
    ['swellhgt', 'water.swell.height', (v: number) => v],
    ['swellperiod', 'water.swell.period', (v: number) => v],
    ['swelldir', 'water.swell.directionTrue', degToRad],
    ['watertemp', 'water.temperature', cToK],
    ['salinity', 'water.salinity', perMilleToRatio],
    ['surfcurrspd', 'water.current.drift', knotsToMs],
    ['surfcurrdir', 'water.current.set', degToRad]
  ].forEach(
    // `as const`-free tuples - widen the tuple entry to a cast triple so the
    // destructure is safe under noUncheckedIndexedAccess.
    (entry) => {
      const [propName, path, f] = entry as [
        string,
        string,
        (v: number) => number
      ]
      if (data[propName] !== undefined) {
        contextPrefix = 'meteo.'
        values.push({
          path: `environment.` + path,
          value: f(data[propName])
        })
      }
    }
  )
  ;[
    ['ice', 'water.ice', iceTable],
    ['precipitation', 'outside.precipitation', precipitationType],
    ['seastate', 'water.seaState', beaufortScale],
    ['waterlevelten', 'water.levelTendency', statusTable],
    ['airpressten', 'outside.pressureTendency', statusTable]
  ].forEach((entry) => {
    const [propName, path, f] = entry as [
      string,
      string,
      Record<number, string>
    ]
    if (data[propName] !== undefined) {
      contextPrefix = 'meteo.'
      values.push(
        {
          path: `environment.` + path,
          value: f[data[propName]] ?? null
        },
        {
          path: `environment.` + path + `Value`,
          value: data[propName]
        }
      )
    }
  })

  if (data.horvisib !== undefined && data.horvisibrange !== undefined) {
    contextPrefix = 'meteo.'
    values.push(
      {
        path: 'environment.outside.horizontalVisibility',
        value: utils.transform(data.horvisib, 'nm', 'm')
      },
      {
        path: 'environment.outside.horizontalVisibility.overRange',
        value: data.horvisibrange
      }
    )
  }

  if (
    data.utcday !== undefined &&
    data.utchour !== undefined &&
    data.utcminute !== undefined
  ) {
    contextPrefix = 'meteo.'
    const y = new Date().getUTCFullYear()
    const m = new Date().getUTCMonth() + 1
    const d = data.utcday
    const h = data.utchour
    const min = data.utcminute
    const date = `${y}-${m.toString().padStart(2, '0')}-${d
      .toString()
      .padStart(2, '0')}T${h.toString().padStart(2, '0')}:${min
      .toString()
      .padStart(2, '0')}:00.000Z`
    values.push({
      path: 'environment.date',
      value: date
    })
  }

  if (values.length === 0) {
    return null
  }

  const delta = {
    context: contextPrefix + `urn:mrn:imo:mmsi:${data.mmsikey || data.mmsi}`,
    updates: [
      {
        source: tags.source,
        timestamp: tags.timestamp,
        values: values
      }
    ]
  }

  return delta
}

export default VDM
