import Parser from '../src/lib'
import * as chai from 'chai'
import chaiHasItem from './helpers/chai-has-item'
const should = chai.Should()

chai.use(chaiHasItem as any)

function sentence(fields: string): string {
  const body = `IIMWV,${fields}`
  const checksum = [...body]
    .reduce((sum, char) => sum ^ char.charCodeAt(0), 0)
    .toString(16)
    .toUpperCase()
    .padStart(2, '0')
  return `$${body}*${checksum}`
}

describe('MWV', () => {
  it('True wind converts ok', () => {
    const delta = new Parser().parse('$IIMWV,074,T,05.85,N,A*2E') as any

    delta.updates[0]!.values.should.containItemWithProperty(
      'path',
      'environment.wind.angleTrueWater'
    )
    delta.updates[0]!.values.should.containItemWithProperty(
      'value',
      1.2915436467707015
    )
  })

  it('Apparent wind converts ok', () => {
    const delta = new Parser().parse('$IIMWV,336,R,13.41,N,A*22') as any

    delta.updates[0]!.values.should.containItemWithProperty(
      'path',
      'environment.wind.angleApparent'
    )
    delta.updates[0]!.values.should.containItemWithProperty(
      'value',
      -0.41887902057428156
    )
  })

  it("Doesn't choke on empty sentences", () => {
    const delta = new Parser().parse('$IIMWV,,,,*4C') as any
    should.equal(delta, null)
  })

  it('Converts wind speed in km/h (K)', () => {
    const delta = new Parser().parse('$IIMWV,074,T,05.85,K,A*2B') as any
    const speed = delta.updates[0]!.values.find(
      (v: any) => v.path === 'environment.wind.speedTrue'
    ).value
    // 5.85 kph -> ~1.625 m/s
    speed.should.be.closeTo(1.625, 0.01)
  })

  it('Defaults to m/s when unit is M', () => {
    const delta = new Parser().parse('$IIMWV,074,T,05.85,M,A*2D') as any
    const speed = delta.updates[0]!.values.find(
      (v: any) => v.path === 'environment.wind.speedTrue'
    ).value
    speed.should.equal(5.85)
  })

  it('Converts wind speed in statute miles per hour (S)', () => {
    const delta = new Parser().parse('$IIMWV,074,T,05.85,S,A*33') as any
    const speed = delta.updates[0]!.values.find(
      (v: any) => v.path === 'environment.wind.speedTrue'
    ).value
    speed.should.be.closeTo(2.615, 0.01)
  })

  for (const [reference, speedPath, anglePath, otherSpeed, otherAngle] of [
    ['R', 'speedApparent', 'angleApparent', 'speedTrue', 'angleTrueWater'],
    ['T', 'speedTrue', 'angleTrueWater', 'speedApparent', 'angleApparent']
  ] as const) {
    it(`Clears invalid ${reference} readings and recovers without clearing other wind data`, () => {
      const parser = new Parser()
      const state: Record<string, unknown> = {}
      const apply = (fields: string) => {
        const delta = parser.parse(sentence(fields))
        for (const update of delta?.updates ?? []) {
          for (const { path, value } of update.values) {
            state[path] = value
          }
        }
      }
      apply('090,R,12,M,A')
      apply('090,T,12,M,A')
      const initialAngle = state[`environment.wind.${anglePath}`] as number
      initialAngle.should.be.closeTo(Math.PI / 2, 1e-8)
      const expected: Record<string, number | null> = {
        [`environment.wind.${speedPath}`]: 12,
        [`environment.wind.${anglePath}`]: initialAngle,
        [`environment.wind.${otherSpeed}`]: 12,
        [`environment.wind.${otherAngle}`]: initialAngle
      }
      state.should.deep.equal(expected)

      // Even plausible numeric fields are unusable when the sensor says V.
      apply(`090,${reference},12,M,V`)
      expected[`environment.wind.${speedPath}`] = null
      expected[`environment.wind.${anglePath}`] = null
      state.should.deep.equal(expected)
      apply(`,${reference},,,V`)
      state.should.deep.equal(expected)

      apply(`270,${reference},8,M,A`)
      expected[`environment.wind.${speedPath}`] = 8
      expected[`environment.wind.${anglePath}`] = -initialAngle
      state.should.deep.equal(expected)
      apply(`0,${reference},0,M,A`)
      expected[`environment.wind.${speedPath}`] = 0
      expected[`environment.wind.${anglePath}`] = 0
      state.should.deep.equal(expected)
    })

    it(`Emits explicit nulls for empty invalid ${reference} readings, including lower case`, () => {
      for (const ref of [reference, reference.toLowerCase()]) {
        const delta = new Parser().parse(sentence(`,${ref},,,v`))
        should.exist(delta)
        delta!.updates[0]!.values.should.deep.equal([
          { path: `environment.wind.${speedPath}`, value: null },
          { path: `environment.wind.${anglePath}`, value: null }
        ])
      }
    })
  }

  it('Does not clear readings for missing/unknown status or an ambiguous invalid reference', () => {
    for (const fields of [
      '090,R,12,M,',
      '090,T,12,M,X',
      '090,,12,M,V',
      '090,X,12,M,V',
      ',R,,M,A',
      ',T,,M,A'
    ]) {
      should.equal(new Parser().parse(sentence(fields)), null)
    }
  })

  it('Rejects an invalid-status sentence with a damaged checksum', () => {
    const valid = sentence('090,R,12,M,V')
    const damaged = valid.slice(0, -2) + (valid.endsWith('00') ? '01' : '00')
    ;(() => new Parser().parse(damaged)).should.throw('invalid')
  })
})
