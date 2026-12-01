import { expect } from 'chai'
import Parser from '../src/lib'
import fixtures from './helpers/ais-navigation-fixtures'

const paths = [
  'navigation.speedOverGround',
  'navigation.courseOverGroundTrue',
  'navigation.headingTrue'
] as const

describe('VDM unavailable navigation data', () => {
  for (const fixture of fixtures) {
    it(`type ${fixture.kind} clears previous readings and recovers to valid zero`, () => {
      const parser = new Parser()
      const state: Record<string, unknown> = {}
      const apply = (sentence: string) => {
        const delta = parser.parse(sentence)!
        expect(delta.context).to.equal('vessels.urn:mrn:imo:mmsi:123456789')
        for (const update of delta.updates) {
          for (const { path, value } of update.values) state[path] = value
        }
      }
      apply(fixture.valid)
      expect(state[paths[0]]).to.be.closeTo(5.14444, 0.00001)
      expect(state[paths[1]]).to.be.closeTo(Math.PI / 2, 1e-8)
      expect(state[paths[2]]).to.be.closeTo(Math.PI / 2, 1e-8)
      apply(fixture.invalid)
      for (const path of paths) expect(state[path], path).to.equal(null)
      expect(state['navigation.position']).to.deep.equal({
        latitude: 50,
        longitude: 2
      })
      apply(fixture.zero)
      for (const path of paths) expect(state[path], path).to.equal(0)
    })

    it(`type ${fixture.kind} unavailable heading leaves available speed/course intact`, () => {
      const delta = new Parser().parse(fixture.headingOnly)!
      const values = delta.updates[0]!.values
      expect(values.find((v) => v.path === paths[2])?.value).to.equal(null)
      expect(values.find((v) => v.path === paths[0])?.value).to.be.closeTo(
        5.14444,
        0.00001
      )
      expect(values.find((v) => v.path === paths[1])?.value).to.be.closeTo(
        Math.PI / 2,
        1e-8
      )
    })
  }

  it('static voyage messages do not clear navigation fields they do not carry', () => {
    const parser = new Parser()
    expect(
      parser.parse(
        '!AIVDM,2,1,0,A,53brRt4000010SG700iE@LE8@Tp4000000000153P615t0Ht0SCkjH4jC1C,0*25'
      )
    ).to.equal(null)
    const delta = parser.parse('!AIVDM,2,2,0,A,`0000000001,2*75')!
    for (const path of paths) {
      expect(delta.updates[0]!.values.find((v) => v.path === path)).to.equal(
        undefined
      )
    }
  })
})
