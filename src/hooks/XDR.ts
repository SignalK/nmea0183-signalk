/**
 * Copyright 2016 Signal K <info@signalk.org> and contributors.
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

import type {
  Delta,
  DeltaValue,
  HookFn,
  ParserInput,
  ParserSession,
  XdrDefinition
} from '../types'

/*
 * XDR - Transducer Measurement
 *
 *        1 2   3 4    5 6   7 8
 *        | |   | |    | |   | |
 * $--XDR,a,x.x,a,c--c,...*hh<CR><LF>
 * Field Number:
 *   1. Transducer type
 *   2. Measurement data
 *   3. Units of measurement
 *   4. Name of transducer
 *   5. More of the same (quadruplets repeat)
 *
 * Transducer names and units are manufacturer-specific, so there is no
 * built-in mapping: callers inject definitions via ParserOptions
 * (`xdrDefinitions`), keyed by transducer name and unit. Quadruplets
 * without a matching definition are ignored, and with no definitions
 * configured XDR sentences produce no delta (previous behaviour).
 */

// Strict decimal only: NMEA numeric fields are decimal, so whitespace,
// hex (0x10), trailing junk (12abc) and Infinity/NaN spellings are
// malformed here even though Number()/parseFloat() would accept some of
// them. This is stricter than utils.floatOrNull (parseFloat-based, so
// floatOrNull('0x10') === 0 and floatOrNull('12abc') === 12); a defined
// transducer must never fabricate a reading from a malformed field.
const DECIMAL_VALUE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

interface ResolvedXdrDefinition {
  path: string
  scale: number
  offset: number
}

function validateDefinition(
  definition: unknown,
  index: number
): Required<XdrDefinition> {
  const label = `xdrDefinitions[${index}]`
  if (
    definition === null ||
    typeof definition !== 'object' ||
    Array.isArray(definition)
  ) {
    throw new TypeError(`XDR definition ${label} must be an object`)
  }
  const { name, unit, path, scale, offset } = definition as XdrDefinition
  if (typeof name !== 'string' || name.trim() === '') {
    throw new TypeError(
      `XDR definition ${label} requires a non-empty string name`
    )
  }
  // unit is required so an omitted unit cannot silently mean
  // "empty unit only"; use '' explicitly for unit-less transducers.
  if (typeof unit !== 'string') {
    throw new TypeError(
      `XDR definition ${label} (${name}) requires a string unit ` +
        `(use '' for a transducer with an empty unit field)`
    )
  }
  if (typeof path !== 'string' || path.trim() === '') {
    throw new TypeError(
      `XDR definition ${label} (${name}) requires a non-empty string path`
    )
  }
  for (const [field, value] of [
    ['scale', scale],
    ['offset', offset]
  ] as const) {
    if (
      value !== undefined &&
      (typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw new TypeError(
        `XDR definition ${label} (${name}) has a non-finite ${field}`
      )
    }
  }
  return { name, unit, path, scale: scale ?? 1, offset: offset ?? 0 }
}

export function createXdrHook(definitions: XdrDefinition[] = []): HookFn {
  if (!Array.isArray(definitions)) {
    throw new TypeError('xdrDefinitions must be an array of XDR definitions')
  }
  // Nested maps keyed by name then unit: no separator-collision class,
  // and only copied, frozen fields are retained, so mutating a
  // definition object after construction cannot bypass validation.
  const byName = new Map<string, Map<string, ResolvedXdrDefinition>>()
  definitions.forEach((definition, index) => {
    const { name, unit, path, scale, offset } = validateDefinition(
      definition,
      index
    )
    let byUnit = byName.get(name)
    if (byUnit === undefined) {
      byUnit = new Map()
      byName.set(name, byUnit)
    }
    if (byUnit.has(unit)) {
      throw new TypeError(
        `duplicate XDR definition for name "${name}" and unit "${unit}"`
      )
    }
    byUnit.set(unit, Object.freeze({ path, scale, offset }))
  })

  return function (input: ParserInput, _session: ParserSession): Delta | null {
    const { parts, tags } = input
    const values: DeltaValue[] = []

    for (let i = 0; i + 3 < parts.length; i += 4) {
      // The transducer type field (parts[i]) is intentionally not part
      // of the key; definitions are keyed by name+unit (see #228).
      const rawValue = parts[i + 1]!
      const unit = parts[i + 2]!
      const name = parts[i + 3]!
      const definition = byName.get(name)?.get(unit)
      if (definition === undefined) {
        continue
      }
      if (rawValue === '') {
        values.push({ path: definition.path, value: null })
        continue
      }
      if (!DECIMAL_VALUE.test(rawValue)) {
        continue
      }
      const value = Number(rawValue) * definition.scale + definition.offset
      if (!Number.isFinite(value)) {
        continue
      }
      values.push({ path: definition.path, value })
    }

    if (values.length === 0) {
      return null
    }

    return {
      updates: [
        {
          source: tags.source,
          timestamp: tags.timestamp,
          values
        }
      ]
    }
  }
}

const XDR: HookFn = createXdrHook()

export default XDR
