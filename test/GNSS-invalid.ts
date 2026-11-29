import { expect } from 'chai'
import Parser from '../src/lib'

function sentence(body: string): string {
  const checksum = [...body]
    .reduce((sum, char) => sum ^ char.charCodeAt(0), 0)
    .toString(16)
    .toUpperCase()
    .padStart(2, '0')
  return `$${body}*${checksum}`
}

describe('GGA/GLL invalid fixes', () => {
  const gga = (quality: string, position = '5958.613,N,02325.928,E') =>
    `GPGGA,121022,${position},${quality},08,0.9,12.3,M,4.5,M,,`
  const gll = (status: string, position = '5958.613,N,02325.928,E') =>
    `GPGLL,${position},121022,${status},D`

  for (const [name, valid, invalid, emptyInvalid, recovered] of [
    ['GGA', gga('1'), gga('0'), gga('0', ',,,'), gga('2', '0000,N,00000,E')],
    ['GLL', gll('A'), gll('V'), gll('V', ',,,'), gll('A', '0000,N,00000,E')]
  ]) {
    it(`${name} clears a retained fix and recovers to valid zero coordinates`, () => {
      const parser = new Parser()
      const state: Record<string, unknown> = {}
      const apply = (body: string) => {
        const delta = parser.parse(sentence(body))
        for (const update of delta?.updates ?? []) {
          for (const { path, value } of update.values) state[path] = value
        }
      }
      apply(valid!)
      expect(state['navigation.position']).to.deep.equal({
        latitude: 59.97688333333333,
        longitude: 23.432133333333333
      })
      // Some receivers keep their last position/height and mark it invalid.
      apply(invalid!)
      expect(state['navigation.position']).to.equal(null)
      if (name === 'GGA') {
        expect(state['navigation.gnss.antennaAltitude']).to.equal(null)
        expect(state['navigation.gnss.methodQuality']).to.equal('no GPS')
        expect(state['navigation.gnss.satellites']).to.equal(8)
      }
      apply(emptyInvalid!)
      expect(state['navigation.position']).to.equal(null)
      apply(recovered!)
      expect(state['navigation.position']).to.deep.equal({
        latitude: 0,
        longitude: 0
      })
      if (name === 'GGA')
        expect(state['navigation.gnss.antennaAltitude']).to.equal(12.3)
    })
  }

  it('GLL emits null even without position or time, including lowercase V', () => {
    for (const status of ['V', 'v']) {
      const delta = new Parser().parse(sentence(`GPGLL,,,,,,${status},N`))
      expect(delta?.updates[0]?.values).to.deep.equal([
        { path: 'navigation.position', value: null }
      ])
    }
  })

  it('GGA preserves nonzero quality modes and missing-quality compatibility', () => {
    for (const quality of ['', '1', '2', '3', '4', '5', '6', '7', '8']) {
      const delta = new Parser().parse(sentence(gga(quality)))
      const values = delta!.updates[0]!.values
      expect(
        values.find((v) => v.path === 'navigation.position')?.value
      ).to.have.property('latitude')
      expect(
        values.find((v) => v.path === 'navigation.gnss.antennaAltitude')?.value
      ).to.equal(12.3)
    }
  })

  it('Rejects damaged invalid messages before they can clear a fix', () => {
    for (const body of [gga('0'), gll('V')]) {
      const parser = new Parser()
      const encoded = sentence(body)
      const damaged =
        encoded.slice(0, -2) + (encoded.endsWith('00') ? '01' : '00')
      expect(() => parser.parse(damaged)).to.throw('invalid')
    }
  })
})
