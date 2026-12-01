/**
 * Copyright 2016 Signal K and Fabian Tollenaar <fabian@signalk.org>.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as utils from '@signalk/nmea0183-utilities'
import type { UnitFormat } from '@signalk/nmea0183-utilities'
import type { Delta, HookFn, ParserInput, ParserSession } from '../types'

const WIND_SPEED_UNITS: Record<string, UnitFormat> = {
  K: 'kph',
  M: 'ms',
  N: 'knots',
  S: 'mph'
}

function convertToWindAngle(angle: number): number {
  const numAngle = angle % 360
  return numAngle > 180 && numAngle <= 360 ? numAngle - 360 : numAngle
}

const MWV: HookFn = function (
  input: ParserInput,
  _session: ParserSession
): Delta | null {
  const { parts, tags } = input

  const status = parts[4]?.toUpperCase()
  if (status !== 'A' && status !== 'V') {
    return null
  }

  const reference = parts[1]?.toUpperCase()
  // An invalid reading clears only the wind reference identified by the sensor.
  if (status === 'V' && reference !== 'R' && reference !== 'T') {
    return null
  }

  const rawAngleDeg = status === 'V' ? null : utils.floatOrNull(parts[0]!)
  const angle =
    rawAngleDeg === null
      ? null
      : utils.transform(convertToWindAngle(rawAngleDeg), 'deg', 'rad')
  const speed =
    status === 'V'
      ? null
      : utils.transformOrNull(
          parts[2]!,
          WIND_SPEED_UNITS[parts[3]!.toUpperCase()] ?? 'ms',
          'ms'
        )

  const valueType = reference === 'R' ? 'Apparent' : 'True'
  const angleType = reference === 'R' ? 'Apparent' : 'TrueWater'

  if (status === 'A' && angle === null && speed === null) {
    return null
  }

  return {
    updates: [
      {
        source: tags.source,
        timestamp: tags.timestamp,
        values: [
          { path: 'environment.wind.speed' + valueType, value: speed },
          { path: 'environment.wind.angle' + angleType, value: angle }
        ]
      }
    ]
  }
}

export default MWV
