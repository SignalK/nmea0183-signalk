/**
 * Copyright 2016 Signal K and contributors.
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

import Parser from '../src/lib'
import * as chai from 'chai'

const expect = chai.expect

const definitions = [
  {
    name: 'ENV_OUTSIDE_T',
    unit: 'C',
    path: 'environment.outside.temperature',
    offset: 273.15
  },
  {
    name: 'ENV_ATMOS_P',
    unit: 'P',
    path: 'environment.outside.pressure'
  },
  {
    name: 'ENV_ATMOS_P',
    unit: 'B',
    path: 'environment.outside.pressure',
    scale: 100000
  }
]

describe('XDR', () => {
  it('maps defined quadruplets to Signal K paths', () => {
    const delta = new Parser({ xdrDefinitions: definitions }).parse(
      '$IIXDR,C,28.69,C,ENV_OUTSIDE_T,P,101400,P,ENV_ATMOS_P*74'
    ) as any

    expect(delta.updates[0].values).to.have.lengthOf(2)
    expect(delta.updates[0].values[0].path).to.equal(
      'environment.outside.temperature'
    )
    expect(delta.updates[0].values[0].value).to.be.closeTo(301.84, 0.005)
    expect(delta.updates[0].values[1]).to.deep.equal({
      path: 'environment.outside.pressure',
      value: 101400
    })
  })

  it('keys definitions by name and unit', () => {
    const delta = new Parser({ xdrDefinitions: definitions }).parse(
      '$IIXDR,P,1.014,B,ENV_ATMOS_P*3F'
    ) as any

    expect(delta.updates[0].values).to.deep.equal([
      { path: 'environment.outside.pressure', value: 101400 }
    ])
  })

  it('returns null when no definitions are configured', () => {
    const delta = new Parser().parse(
      '$IIXDR,C,28.69,C,ENV_OUTSIDE_T,P,101400,P,ENV_ATMOS_P*74'
    )

    expect(delta).to.be.null
  })

  it('returns null for no-match name or unit', () => {
    const parser = new Parser({ xdrDefinitions: definitions })

    expect(parser.parse('$IIXDR,C,28.69,C,UNKNOWN_T*26')).to.be.null
    expect(parser.parse('$IIXDR,C,28.69,F,ENV_OUTSIDE_T*3C')).to.be.null
  })

  it('emits null for a defined transducer with an empty value', () => {
    const delta = new Parser({ xdrDefinitions: definitions }).parse(
      '$IIXDR,C,,C,ENV_OUTSIDE_T*12'
    ) as any

    expect(delta.updates[0].values).to.deep.equal([
      { path: 'environment.outside.temperature', value: null }
    ])
  })

  it('skips malformed quadruplets but keeps valid ones', () => {
    const parser = new Parser({ xdrDefinitions: definitions })
    const delta = parser.parse(
      '$IIXDR,C,abc,C,ENV_OUTSIDE_T,P,101400,P,ENV_ATMOS_P*3F'
    ) as any

    expect(delta.updates[0].values).to.deep.equal([
      { path: 'environment.outside.pressure', value: 101400 }
    ])
    expect(parser.parse('$IIXDR,C,28.69,C*49')).to.be.null
  })

  it('rejects duplicate name+unit definitions', () => {
    expect(
      () =>
        new Parser({
          xdrDefinitions: [definitions[0]!, { ...definitions[0]! }]
        })
    ).to.throw(TypeError, /duplicate XDR definition/)
  })

  describe('strict numeric parsing (G7 B1)', () => {
    const parser = () =>
      new Parser({
        validateChecksum: false,
        xdrDefinitions: [
          { name: 'T', unit: 'C', path: 'env.temp', offset: 273.15 },
          { name: 'P', unit: 'P', path: 'env.pressure', scale: 10 }
        ]
      })

    it('skips whitespace-only, hex and malformed values', () => {
      for (const raw of [' ', '0x10', '12abc', 'Infinity', 'NaN', '1,5']) {
        expect(
          parser().parse(`$IIXDR,C,${raw},C,T*00`),
          `raw=${JSON.stringify(raw)}`
        ).to.be.null
      }
    })

    it('skips values that overflow when scaled', () => {
      expect(parser().parse('$IIXDR,P,1e308,P,P*00')).to.be.null
      expect(parser().parse('$IIXDR,P,1e999,P,P*00')).to.be.null
    })

    it('still accepts plain decimal and exponent forms', () => {
      const delta = parser().parse('$IIXDR,C,-.5,C,T*00') as any
      expect(delta.updates[0].values[0].value).to.be.closeTo(272.65, 1e-9)
      const delta2 = parser().parse('$IIXDR,P,1e2,P,P*00') as any
      expect(delta2.updates[0].values[0].value).to.equal(1000)
    })
  })

  describe('definition validation (G7 M1/M2)', () => {
    it('requires an explicit unit; empty string matches empty unit', () => {
      expect(
        () =>
          new Parser({
            xdrDefinitions: [{ name: 'T', path: 'env.temp' } as any]
          })
      ).to.throw(TypeError, /unit/)
      expect(
        () =>
          new Parser({
            xdrDefinitions: [{ name: 'T', unit: null, path: 'env.temp' } as any]
          })
      ).to.throw(TypeError, /unit/)

      const parser = new Parser({
        validateChecksum: false,
        xdrDefinitions: [{ name: 'T', unit: '', path: 'env.temp' }]
      })
      const delta = parser.parse('$IIXDR,C,1,,T*00') as any
      expect(delta.updates[0].values).to.deep.equal([
        { path: 'env.temp', value: 1 }
      ])
      expect(parser.parse('$IIXDR,C,1,C,T*00')).to.be.null
    })

    it('rejects non-array definitions and non-object entries clearly', () => {
      for (const bad of [null, {}, 'T', [null], [42], [['T']]]) {
        expect(
          () => new Parser({ xdrDefinitions: bad as any }),
          JSON.stringify(bad)
        ).to.throw(TypeError, /xdrDefinitions|XDR definition/)
      }
    })

    it('rejects blank or non-string name and path', () => {
      for (const bad of [
        { name: ' ', unit: 'C', path: 'env.temp' },
        { name: 'T', unit: 'C', path: ' ' },
        { name: 'T', unit: 'C', path: 42 },
        { name: 42, unit: 'C', path: 'env.temp' }
      ]) {
        expect(() => new Parser({ xdrDefinitions: [bad as any] })).to.throw(
          TypeError,
          /XDR definition/
        )
      }
    })

    it('is not affected by mutating definitions after construction', () => {
      const definition: any = {
        name: 'T',
        unit: 'C',
        path: 'env.temp',
        scale: 1
      }
      const parser = new Parser({
        validateChecksum: false,
        xdrDefinitions: [definition]
      })
      definition.scale = Infinity
      definition.path = 'hacked'
      definition.name = 'X'

      const delta = parser.parse('$IIXDR,C,2,C,T*00') as any
      expect(delta.updates[0].values).to.deep.equal([
        { path: 'env.temp', value: 2 }
      ])
    })
  })

  it('ignores the transducer type field (name+unit keying)', () => {
    const parser = new Parser({
      validateChecksum: false,
      xdrDefinitions: [{ name: 'T', unit: 'C', path: 'env.temp' }]
    })
    for (const sentence of ['$IIXDR,A,1,C,T*00', '$IIXDR,,1,C,T*00']) {
      const delta = parser.parse(sentence) as any
      expect(delta.updates[0].values).to.deep.equal([
        { path: 'env.temp', value: 1 }
      ])
    }
  })

  it('emits repeated paths in order, so the last value wins downstream', () => {
    const parser = new Parser({
      validateChecksum: false,
      xdrDefinitions: [
        { name: 'T', unit: 'C', path: 'env.temp', offset: 273.15 }
      ]
    })
    const delta = parser.parse('$IIXDR,C,1,C,T,C,2,C,T*00') as any
    expect(delta.updates[0].values).to.deep.equal([
      { path: 'env.temp', value: 274.15 },
      { path: 'env.temp', value: 275.15 }
    ])
  })
})
