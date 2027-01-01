import Parser from '../src/lib'
import * as chai from 'chai'
import * as signalkSchema from '@signalk/signalk-schema'
const should = chai.Should()

chai.use(signalkSchema.chaiModule as any)
import toFull from './toFull'
import withClock from './helpers/with-clock'
import {
  aivdm,
  binaryBroadcastHeader,
  circle,
  imoAreaNotice,
  noticeHeader,
  NOT_AVAILABLE_LON,
  receivedAt,
  rectangle,
  relativePoints,
  reservedShape,
  sector,
  zeroFilled
} from './helpers/ais-area-notice'
import type { BitField, NoticeHeader } from './helpers/ais-area-notice'

const sentences = [
  '!AIVDM,2,1,0,A,53brRt4000010SG700iE@LE8@Tp4000000000153P615t0Ht0SCkjH4jC1C,0*25\n',
  '!AIVDM,2,2,0,A,`0000000001,2*75\n'
]

describe('VDM', function () {
  it('Multiline converts ok', () => {
    const parser = new Parser()
    let delta = parser.parse(sentences[0]!) as any
    should.equal(delta, null)

    delta = parser.parse(sentences[1]!) as any

    should.not.exist(delta.updates[0]!.source.label)
    delta.updates[0]!.source.talker.should.equal('AI')

    delta.context.should.equal('vessels.urn:mrn:imo:mmsi:246326000')
    delta.updates[0]!.values.filter(
      (pathValue: any) => pathValue.path === ''
    )[0].value.mmsi.should.equal('246326000')
    delta.updates[0]!.values.filter(
      (pathValue: any) => pathValue.path === ''
    )[1].value.name.should.equal('UTGERDINA')
    delta.updates[0]!.values.filter(
      (pathValue: any) => pathValue.path === ''
    )[2].value.communication.callsignVhf.should.equal('PH510')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'design.length'
    )!.value.overall.should.equal(641)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'design.beam'
    )!.value.should.equal(65)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'design.draft'
    )!.value.current.should.equal(14.1)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.fromBow'
    )!.value.should.equal(256)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.fromCenter'
    )!.value.should.equal(-27.5)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.destination.commonName'
    )!.value.should.equal('OOI SILEN')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'design.aisShipType'
    )!.value.id.should.equal(67)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'design.aisShipType'
    )!.value.name.should.equal('Passenger ship')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.class'
    )!.value.should.equal('A')

    toFull(delta).should.be.validSignalK
  })

  it('AIS type 5 with past-year ETA rolls forward to next year', () => {
    // ETA month=1, day=1: unless run on Jan 1 UTC, this is already past in
    // the current year and should roll to next year.
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,51mg=5D0?JU905=@=<105=@p4lD0000000000016<PjDN0@P0JD0Dm81E0H11Dm00000000,2*32\n'
    ) as any
    const eta = delta.updates[0]!.values.find(
      (pv: any) => pv.path === 'navigation.destination.eta'
    )
    const now = new Date()
    const currentYearEta = new Date(
      Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0)
    )
    const expectedYear =
      currentYearEta.getTime() < now.getTime()
        ? now.getUTCFullYear() + 1
        : now.getUTCFullYear()
    eta.value.should.equal(
      new Date(Date.UTC(expectedYear, 0, 1, 0, 0, 0, 0)).toISOString()
    )
  })

  it('AIS type 5 with valid ETA produces navigation.destination.eta', () => {
    // Type 5 encoded with etaMo=6, etaDay=15, etaHr=10, etaMin=30.
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,51mg=5D0Bm`L<4hh001@E=A<PU00000000000016<Pj:51WbN=kV@h00000000000000000,2*70\n'
    ) as any
    const etaValue = delta.updates[0]!.values.find(
      (pv: any) => pv.path === 'navigation.destination.eta'
    ).value

    // AIS ETA has no year: current year when still upcoming, else next year.
    const now = new Date()
    const currentYearEta = new Date(
      Date.UTC(now.getUTCFullYear(), 5, 15, 10, 30, 0, 0)
    )
    const expectedYear =
      currentYearEta.getTime() < now.getTime()
        ? now.getUTCFullYear() + 1
        : now.getUTCFullYear()
    const expected = new Date(
      Date.UTC(expectedYear, 5, 15, 10, 30, 0, 0)
    ).toISOString()
    etaValue.should.equal(expected)
  })

  it("AIS type 5 with 'not available' ETA sentinels omits ETA", () => {
    // Type 5 encoded with etaMo=0, etaDay=0, etaHr=24, etaMin=60.
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,51mg=5D0Bm`L<4hh001@E=@p4000000000000016<Pj:500Ht=kSkQ@0000000000000000,2*2D\n'
    ) as any
    should.not.exist(
      delta.updates[0]!.values.find(
        (pv: any) => pv.path === 'navigation.destination.eta'
      )
    )
  })

  it('AIS non-type-5 message does not include ETA', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,B,13aGra0P00PHid>NK9<2FOvHR624,0*3E\n'
    ) as any
    should.not.exist(
      delta.updates[0]!.values.find(
        (pv: any) => pv.path === 'navigation.destination.eta'
      )
    )
  })

  it('Single line converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,13aEOK?P00PD2wVMdLDRhgvL289?,0*26\n'
    ) as any
    delta.context.should.equal('vessels.urn:mrn:imo:mmsi:244670316')
  })

  it('Unavailable speed, course and heading emit null', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,33@nwqwP?w<ovH0kOqP>4?wp0000,0*0B\n'
    ) as any
    delta.context.should.equal('vessels.urn:mrn:imo:mmsi:219004903')
    for (const path of [
      'navigation.headingTrue',
      'navigation.courseOverGroundTrue',
      'navigation.speedOverGround'
    ]) {
      const value = delta.updates[0].values.find((pv: any) => pv.path === path)
      should.exist(value)
      should.equal(value.value, null)
    }
    // rot=-128 (no turn information) must not emit a rateOfTurn
    should.not.exist(
      delta.updates[0]!.values.find((pv: any) => {
        return pv.path === 'navigation.rateOfTurn'
      })
    )
  })

  it('AIS rate-of-turn decoding (types 1/2/3)', () => {
    const cases = [
      // sentence,                                                   expectedRad (null = not emitted)
      // Generated via ggencoder.AisEncode with known rot raw values:
      // rot=0  -> not turning (emit 0)
      ['!AIVDM,1,1,,A,13aEOK000j0Fpn0NDrh3Q2mp0000,0*5B', 0],
      // rot=50  -> ~111.6 deg/min right = ~0.03247 rad/s
      ['!AIVDM,1,1,,A,13aEOK0<Pj0Fpn0NDrh3Q2mp0000,0*37', '>0'],
      // rot=-50 -> ~-111.6 deg/min = ~-0.03247 rad/s
      ['!AIVDM,1,1,,A,13aEOK0kPj0Fpn0NDrh3Q2mp0000,0*60', '<0'],
      // rot=127 -> saturated "turning right, no rate available" -> not emitted
      ['!AIVDM,1,1,,A,13aEOK0Ohj0Fpn0NDrh3Q2mp0000,0*7C', null],
      // rot=-127 -> saturated "turning left, no rate available" -> not emitted
      ['!AIVDM,1,1,,A,13aEOK0P@j0Fpn0NDrh3Q2mp0000,0*4B', null],
      // rot=-128 -> no turn information -> not emitted
      ['!AIVDM,1,1,,A,13aEOK0P0j0Fpn0NDrh3Q2mp0000,0*3B', null]
    ]
    for (const [sentence, expected] of cases) {
      const delta = new Parser().parse(sentence + '\n') as any
      const rot = delta.updates[0]!.values.find(
        (pv: any) => pv.path === 'navigation.rateOfTurn'
      )
      if (expected === null) {
        should.not.exist(
          rot,
          `rateOfTurn should not be emitted for ${sentence}`
        )
      } else if (expected === 0) {
        rot.value.should.equal(0)
      } else if (expected === '>0') {
        rot.value.should.be.greaterThan(0)
      } else if (expected === '<0') {
        rot.value.should.be.lessThan(0)
      }
    }
    // Symmetry: rot=+50 and rot=-50 should have equal magnitude, opposite sign
    const pos = (
      (
        new Parser().parse(
          '!AIVDM,1,1,,A,13aEOK0<Pj0Fpn0NDrh3Q2mp0000,0*37\n'
        ) as any
      ).updates[0]!.values.find(
        (pv: any) => pv.path === 'navigation.rateOfTurn'
      ) as any
    ).value as number
    const neg = (
      (
        new Parser().parse(
          '!AIVDM,1,1,,A,13aEOK0kPj0Fpn0NDrh3Q2mp0000,0*60\n'
        ) as any
      ).updates[0]!.values.find(
        (pv: any) => pv.path === 'navigation.rateOfTurn'
      ) as any
    ).value as number
    pos.should.be.closeTo(-neg, 1e-12)
    // Sanity-check the magnitude: rot=50 -> (50/4.733)^2 deg/min -> rad/s.
    // Tolerance is loose enough to absorb the small deg->rad constant delta
    // between utils.transform and Math.PI/180.
    const expectedDegPerMin = Math.pow(50 / 4.733, 2)
    const expectedRadPerSec = (expectedDegPerMin * Math.PI) / 180 / 60
    pos.should.be.closeTo(expectedRadPerSec, 1e-10)
  })

  it('AtoN converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,E>k`sUoJK@@@@@@@@@@@@@@@@@@MAhJS;@neP00000N000,0*0D\n'
    ) as any
    delta.context.should.equal('atons.urn:mrn:imo:mmsi:993672087')
    delta.updates[0]!.values.filter(
      (pathValue: any) => pathValue.path === ''
    )[0].value.mmsi.should.equal('993672087')
    delta.updates[0]!.values.filter(
      (pathValue: any) => pathValue.path === ''
    )[1].value.name.should.equal('46')

    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.position'
    )!.value.longitude.should.equal(-76.128155)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.position'
    )!.value.latitude.should.equal(39.36828666666667)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'atonType'
    )!.value.name.should.equal('Beacon, Starboard Hand')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'atonType'
    )!.value.id.should.equal(14)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.class'
    )!.value.should.equal('ATON')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'offPosition'
    )!.value.should.equal(false)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'virtual'
    )!.value.should.equal(false)
  })

  it('SAR aircraft', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,91b4uGhW1>QjIv@RMAgFlwh20<2L,0*72\n'
    ) as any
    delta.context.should.equal('aircraft.urn:mrn:imo:mmsi:111230303')
    delta.updates[0]!.values[3]!.path.should.equal('navigation.position')
    delta.updates[0]!.values[3]!.value.longitude.should.equal(
      24.992333333333335
    )
    delta.updates[0]!.values[3]!.value.latitude.should.equal(60.21876833333334)
    delta.updates[0]!.values[1]!.path.should.equal('navigation.speedOverGround')
    delta.updates[0]!.values[1]!.value.should.equal(40.12667683209147)
    delta.updates[0]!.values[2]!.path.should.equal(
      'navigation.courseOverGroundTrue'
    )
    delta.updates[0]!.values[2]!.value.should.equal(3.049090203930291)
  })

  it('SART, MOB and EPIRB devices are placed under sar', () => {
    const beacons: Record<string, string> = {
      '970611234': '!AIVDM,1,1,,A,1>MaJ8fP01QkGThRM?04lgvt0000,0*2C\n',
      '972611234': '!AIVDM,1,1,,A,1>OSN`fP01QkGThRM?04lgvt0000,0*40\n',
      '974611234': '!AIVDM,1,1,,A,1>QMS8fP01QkGThRM?04lgvt0000,0*05\n'
    }
    for (const [mmsi, sentence] of Object.entries(beacons)) {
      const delta = new Parser().parse(sentence) as any
      delta.context.should.equal(`sar.urn:mrn:imo:mmsi:${mmsi}`)
    }
  })

  it('Base station (type 4) is placed under shore.basestations, not vessels or atons', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,403OviQuMGCqWrRO9>E6fE700@GO,0*4D\n'
    ) as any
    delta.context.should.equal('shore.basestations.urn:mrn:imo:mmsi:003669702')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.class'
    )!.value.should.equal('BASE')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.position'
    )!.value.longitude.should.equal(-76.35236166666667)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.position'
    )!.value.latitude.should.equal(36.883766666666666)
  })

  it('UTC/date response (type 11) from a coast station is a base station', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,;028j9Qvc;VdDOo@=FE8vHi00000,0*7C\n'
    ) as any
    delta.context.should.equal('shore.basestations.urn:mrn:imo:mmsi:002241062')
    delta.updates[0]!.values.should.deep.include({
      path: 'sensors.ais.class',
      value: 'BASE'
    })
    delta.updates[0]!.values.should.deep.include({
      path: 'navigation.position',
      value: { longitude: -1.910755, latitude: 36.945231666666665 }
    })
  })

  it('UTC/date response (type 11) from a ship stays under vessels', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,;3EfFn1vc;VdDOo@=FE8vHi00000,0*4D\n'
    ) as any
    delta.context.should.equal('vessels.urn:mrn:imo:mmsi:224106200')
    delta.updates[0]!.values.some(
      (pathValue: any) => pathValue.path === 'sensors.ais.class'
    ).should.equal(false)
  })

  it('class B position report with non-AI talker', () => {
    const delta = new Parser().parse(
      '!BSVDM,1,1,,A,B6CdCm0t3`tba35f@V9faHi7kP06,0*41\n'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.class'
    )!.value.should.equal('B')
  })

  it("Doesn't choke on empty sentences", () => {
    const delta = new Parser().parse('!AIVDM,,,,,,*57') as any
    should.equal(delta, null)
  })

  it('class A position report with nav status motoring converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,B,13aGra0P00PHid>NK9<2FOvHR624,0*3E\n'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.state'
    )!.value.should.equal('motoring')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.class'
    )!.value.should.equal('A')
  })

  it('Off Position AtoN converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,E>k`sV6rKP00000000000000000=Al7t;A5E800000N@00,0*43\n'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'offPosition'
    )!.value.should.equal(true)
  })

  it('class A position report with specialManeuver converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,B,13aGra0P00PHid>NK9<2FOvHR624,0*3E\n'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.specialManeuver'
    )!.value.should.equal('not engaged')
  })

  it('class A position report with specialManeuver converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,B,13aGra0P00PHid>NK9<2FOvHR624,0*3E\n'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'navigation.specialManeuver'
    )!.value.should.equal('not engaged')
  })

  it('msg type 8 converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,85Mv070j2d>=<e<<=PQhhg`59P00,0*26'
    ) as any
    delta.context.should.equal('vessels.urn:mrn:imo:mmsi:366968860')
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.designatedAreaCode'
    )!.value.should.equal(200)
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'sensors.ais.functionalId'
    )!.value.should.equal(10)
  })

  describe('area notices', () => {
    const parseAll = (sentences: string[]): any => {
      const parser = new Parser()
      let delta: any = null
      sentences.forEach((sentence) => {
        delta = parser.parse(sentence)
      })
      return delta
    }
    const valueAt = (delta: any, path: string): any =>
      delta.updates[0]!.values.find(
        (pathValue: any) => pathValue.path === path
      )!.value
    const shouldBeNear = (actual: number[], expected: number[]) => {
      actual[0]!.should.be.closeTo(expected[0]!, 1e-6)
      actual[1]!.should.be.closeTo(expected[1]!, 1e-6)
    }

    it('IMO area notice (8/1.22) circle converts ok', () => {
      const delta = parseAll([
        '!AIVDM,1,1,0,B,803Ovrh0EPM0WB0h2l0MwJUi=6B4G9000aip8<2Bt2Hq2Qhp,0*01'
      ])
      delta.context.should.equal('areas.urn:mrn:imo:mmsi:003669739:29')
      valueAt(delta, 'sensors.ais.designatedAreaCode').should.equal(1)
      valueAt(delta, 'sensors.ais.functionalId').should.equal(22)
      should.not.exist(
        delta.updates[0]!.values.find(
          (pathValue: any) => pathValue.path === 'navigation.position'
        )
      )

      const notice = valueAt(delta, 'notice')
      notice.linkId.should.equal(29)
      notice.type.should.equal(1)
      notice.description.should.equal(
        'Caution Area: Marine mammals in area - reduce speed'
      )
      notice.text.should.equal('NOAA RW SGHTNG')
      notice.start.should.match(/-03-20T16:06:00\.000Z$/)
      ;(Date.parse(notice.end) - Date.parse(notice.start)).should.equal(
        1440 * 60000
      )

      notice.geometry.type.should.equal('FeatureCollection')
      notice.geometry.features.length.should.equal(1)
      const circle = notice.geometry.features[0]
      circle.properties.shape.should.equal('circle')
      circle.properties.radius.should.equal(14810)
      circle.geometry.type.should.equal('Polygon')
      const ring = circle.geometry.coordinates[0]
      ring[0].should.deep.equal(ring[ring.length - 1])
    })

    it('IMO area notice (8/1.22) polygon starts at the preceding point and closes', () => {
      const delta = parseAll([
        '!AIVDM,2,1,1,A,803Ovrh0EPJ0Vvch00@=w52I9BK<00000VFHkP0>D>3,0*24',
        '!AIVDM,2,2,1,A,;J005>?11PBGP4=1PPP,0*3F'
      ])
      const notice = valueAt(delta, 'notice')
      notice.text.should.equal('NOAA RW DMA')
      notice.geometry.features.length.should.equal(1)
      const polygon = notice.geometry.features[0]
      polygon.properties.shape.should.equal('polygon')
      const ring = polygon.geometry.coordinates[0]
      ring.length.should.equal(5)
      shouldBeNear(ring[0], [-70.40821666666666, 40.02495])
      ring[4].should.deep.equal(ring[0])
    })

    it('USCG geographic notice (8/367.22) continues polylines as one line', () => {
      const delta = parseAll([
        '!ANVDM,2,1,0,B,8h3Ovq1KmP@N<95=`2l01=dN<b7pGeP00000LL8PSV8RQ8cTs5H0LTHh477P,0*36',
        '!ANVDM,2,2,0,B,Rpus@000,0*46'
      ])
      delta.context.should.equal('areas.urn:mrn:imo:mmsi:003669732:30')
      valueAt(delta, 'sensors.ais.designatedAreaCode').should.equal(367)
      const notice = valueAt(delta, 'notice')
      notice.version.should.equal(1)
      should.not.exist(notice.action)
      notice.description.should.equal(
        'Environmental Caution: Hazardous sea ice i.e. icebergs and growlers'
      )
      notice.geometry.features.length.should.equal(1)
      const line = notice.geometry.features[0]
      line.geometry.type.should.equal('LineString')
      // point 0 plus 4 + 3 rhumb line legs
      const expected = [
        [-175.829165, 59.367222],
        [-175.617322, 59.322482],
        [-175.181864, 59.218723],
        [-174.956775, 59.113005],
        [-174.841703, 58.970097],
        [-174.652368, 58.827795],
        [-174.340706, 58.684777],
        [-174.063811, 58.515867]
      ]
      line.geometry.coordinates.length.should.equal(expected.length)
      line.geometry.coordinates.forEach((point: number[], i: number) =>
        shouldBeNear(point, expected[i]!)
      )
    })

    it('USCG geographic notice (8/367.22) rectangle and sector convert ok', () => {
      const rectangle = valueAt(
        parseAll(['!AIVDM,1,1,0,A,85M:Ih1KmPAVhjAs80e0;cKBN1N:W8Q@:2`0,0*0C']),
        'notice'
      ).geometry.features[0]
      rectangle.properties.should.deep.equal({
        shape: 'rectangle',
        east: 400,
        north: 200,
        orientation: 42
      })
      const corners = rectangle.geometry.coordinates[0]
      ;[
        [-71.91, 41.141667],
        [-71.90645, 41.13926],
        [-71.904852, 41.140596],
        [-71.908402, 41.143003],
        [-71.91, 41.141667]
      ].forEach((corner, i) => shouldBeNear(corners[i], corner))

      const sector = valueAt(
        parseAll(['!AIVDM,1,1,0,A,85M:Ih1KmPAW5BAs80e0EcN<11N6th@6BgL8,0*13']),
        'notice'
      ).geometry.features[0]
      sector.properties.should.deep.equal({
        shape: 'sector',
        radius: 5000,
        left: 175,
        right: 225
      })
      const ring = sector.geometry.coordinates[0]
      shouldBeNear(ring[0], [-71.75166666666667, 41.11666666666667])
      ring[ring.length - 1].should.deep.equal(ring[0])
    })

    it('USCG geographic notice (8/367.22) release 2 action converts ok', () => {
      const notice = valueAt(
        parseAll(['!AIVDM,1,1,,B,8h3Ovq1KmPQ`08b8007T3ct5uAPmtlAkh000,0*3B']),
        'notice'
      )
      notice.version.should.equal(2)
      notice.action.should.equal('directive')
    })

    it('area notice without start time or duration is cancelled', () => {
      const notice = valueAt(
        parseAll(['!AIVDM,1,1,,A,803Ow2iKmPFJwP37P000bbHHsrPbJP000000,0*6E']),
        'notice'
      )
      notice.cancelled.should.equal(true)
      should.not.exist(notice.start)
      should.not.exist(notice.end)
      notice.text.should.equal('USCG_TEST')
      should.equal(notice.geometry, null)
    })

    it('active notice says so explicitly', () => {
      const notice = valueAt(
        parseAll([imoAreaNotice({ subareas: [circle(-70.5, 40, 0)] })]),
        'notice'
      )
      notice.cancelled.should.equal(false)
    })

    describe('start year', () => {
      const startAndEnd = (header: NoticeHeader, received?: string) => {
        const sentence = imoAreaNotice({
          ...header,
          subareas: [circle(-70.5, 40, 0)]
        })
        const notice = valueAt(
          parseAll([received ? receivedAt(received, sentence) : sentence]),
          'notice'
        )
        return [notice.start, notice.end]
      }

      // A week-long notice issued just before new year and received after it
      it('is last year for a notice received after new year', () => {
        startAndEnd(
          { month: 12, day: 30, hour: 0, minute: 0, duration: 7 * 1440 },
          '2027-01-02T12:00:00Z'
        ).should.deep.equal([
          '2026-12-30T00:00:00.000Z',
          '2027-01-06T00:00:00.000Z'
        ])
      })

      // A seasonal notice, e.g. a right whale management area, in force
      // from late autumn into the next year
      it('is last year for a long notice started in November', () => {
        startAndEnd(
          { month: 11, day: 20, hour: 6, minute: 30, duration: 90 * 1440 },
          '2027-01-15T08:00:00Z'
        ).should.deep.equal([
          '2026-11-20T06:30:00.000Z',
          '2027-02-18T06:30:00.000Z'
        ])
      })

      it('is next year for a notice announced before new year', () => {
        startAndEnd(
          { month: 1, day: 2, hour: 9, minute: 0, duration: 60 },
          '2026-12-30T12:00:00Z'
        ).should.deep.equal([
          '2027-01-02T09:00:00.000Z',
          '2027-01-02T10:00:00.000Z'
        ])
      })

      it('is this year within the year', () => {
        startAndEnd(
          { month: 6, day: 1, hour: 0, minute: 0, duration: 60 },
          '2027-06-03T00:00:00Z'
        )[0].should.equal('2027-06-01T00:00:00.000Z')
      })

      it('uses the host clock without a tag block time', () => {
        withClock('2027-01-02T12:00:00Z', () =>
          startAndEnd({ month: 12, day: 30, hour: 0, minute: 0 })
        )[0].should.equal('2026-12-30T00:00:00.000Z')
      })

      it('accepts 29 February in a leap year', () => {
        startAndEnd(
          { month: 2, day: 29, hour: 0, minute: 0 },
          '2028-03-01T00:00:00Z'
        )[0].should.equal('2028-02-29T00:00:00.000Z')
      })

      it('omits a 29 February start no nearby year has', () => {
        startAndEnd(
          { month: 2, day: 29, hour: 0, minute: 0 },
          '2027-03-01T00:00:00Z'
        ).should.deep.equal([undefined, undefined])
      })

      it('omits an impossible start date', () => {
        startAndEnd(
          { month: 2, day: 31, hour: 0, minute: 0 },
          '2027-02-15T00:00:00Z'
        ).should.deep.equal([undefined, undefined])
      })

      it('omits a start whose hour is not available', () => {
        startAndEnd(
          { month: 6, day: 1, hour: 24, minute: 0 },
          '2027-06-03T00:00:00Z'
        ).should.deep.equal([undefined, undefined])
      })

      it('has no end for an undefined duration', () => {
        const [start, end] = startAndEnd(
          { month: 6, day: 1, hour: 0, minute: 0, duration: 262143 },
          '2027-06-03T00:00:00Z'
        )
        start.should.equal('2027-06-01T00:00:00.000Z')
        should.not.exist(end)
      })
    })

    describe('cancellation', () => {
      const uscgHeaderOnly = (header: NoticeHeader) =>
        aivdm([
          ...binaryBroadcastHeader(3669732, 367, 22),
          [1, 6], // message version
          ...noticeHeader(header),
          [0, 1], // advisement
          [0, 2] // spare
        ])

      it('publishes a header-only cancellation (type 126)', () => {
        const delta = parseAll([imoAreaNotice({ linkId: 29, type: 126 })])
        delta.context.should.equal('areas.urn:mrn:imo:mmsi:003669739:29')
        const notice = valueAt(delta, 'notice')
        notice.linkId.should.equal(29)
        notice.type.should.equal(126)
        notice.cancelled.should.equal(true)
        should.equal(notice.geometry, null)
        should.not.exist(notice.start)
        should.not.exist(notice.end)
      })

      it('publishes a header-only cancellation (duration 0)', () => {
        const notice = valueAt(
          parseAll([imoAreaNotice({ linkId: 29, duration: 0 })]),
          'notice'
        )
        notice.type.should.equal(1)
        notice.cancelled.should.equal(true)
        should.equal(notice.geometry, null)
      })

      it('publishes a header-only USCG cancellation', () => {
        const delta = parseAll([uscgHeaderOnly({ linkId: 30, type: 126 })])
        delta.context.should.equal('areas.urn:mrn:imo:mmsi:003669732:30')
        valueAt(delta, 'sensors.ais.designatedAreaCode').should.equal(367)
        valueAt(delta, 'notice').cancelled.should.equal(true)
      })

      it('ignores a header-only notice that is not a cancellation', () => {
        should.equal(parseAll([imoAreaNotice({ linkId: 29 })]), null)
      })

      it('ignores a cancellation without a linkage ID', () => {
        // Without a linkage ID there is no way to tell which notice it cancels
        should.equal(parseAll([imoAreaNotice({ linkId: 0, type: 126 })]), null)
        should.equal(
          parseAll([
            imoAreaNotice({
              linkId: 0,
              duration: 0,
              subareas: [circle(-70.5, 40, 0)]
            })
          ]),
          null
        )
      })

      it('cancels a notice that has sub-areas', () => {
        const notice = valueAt(
          parseAll([
            imoAreaNotice({
              linkId: 29,
              type: 126,
              subareas: [circle(1, 2, 0)]
            })
          ]),
          'notice'
        )
        notice.cancelled.should.equal(true)
        should.equal(notice.geometry, null)
      })
    })

    describe('linkage ID not available', () => {
      const contextOf = (subareas: BitField[][]) =>
        parseAll([imoAreaNotice({ linkId: 0, subareas })]).context

      it('keeps notices from one station apart', () => {
        const first = contextOf([circle(-70.5, 40, 0)])
        const second = contextOf([circle(-70.6, 40, 0)])
        first.should.match(/^areas\.urn:mrn:imo:mmsi:003669739:0-[0-9a-f]{8}$/)
        second.should.match(/^areas\.urn:mrn:imo:mmsi:003669739:0-[0-9a-f]{8}$/)
        first.should.not.equal(second)
      })

      it('keeps a repeated notice under one context', () => {
        contextOf([circle(-70.5, 40, 0)]).should.equal(
          contextOf([circle(-70.5, 40, 0)])
        )
      })
    })

    describe('geometry', () => {
      const featuresOf = (subareas: BitField[][]) =>
        valueAt(parseAll([imoAreaNotice({ subareas })]), 'notice').geometry
          .features
      // Twice the signed area: positive for a counterclockwise ring
      const signedArea = (ring: number[][]) =>
        ring
          .slice(1)
          .reduce(
            (sum, [x, y], i) => sum + (ring[i]![0]! * y! - x! * ring[i]![1]!),
            0
          )

      it('keeps the anchor point for a polygon with too few points', () => {
        const features = featuresOf([
          circle(-70.5, 40, 0),
          relativePoints('polygon', [[90, 1000]])
        ])
        features.length.should.equal(1)
        features[0].geometry.should.deep.equal({
          type: 'Point',
          coordinates: [-70.5, 40]
        })
      })

      it('keeps the anchor point for a polyline without points', () => {
        const features = featuresOf([
          circle(-70.5, 40, 0),
          relativePoints('polyline', [])
        ])
        features.length.should.equal(1)
        features[0].geometry.type.should.equal('Point')
      })

      it('replaces the anchor point by a valid polygon', () => {
        const features = featuresOf([
          circle(-70.5, 40, 0),
          relativePoints('polygon', [
            [90, 1000],
            [0, 1000]
          ])
        ])
        features.length.should.equal(1)
        features[0].geometry.type.should.equal('Polygon')
        features[0].geometry.coordinates[0].length.should.equal(4)
      })

      it('drops a zero-filled sub-area', () => {
        const features = featuresOf([circle(-70.5, 40, 0), zeroFilled])
        features.length.should.equal(1)
        features[0].geometry.coordinates.should.deep.equal([-70.5, 40])
      })

      it('does not attach a polyline to an anchor before a position that is not available', () => {
        const features = featuresOf([
          circle(-70.5, 40, 0),
          circle(NOT_AVAILABLE_LON, 40, 0),
          relativePoints('polyline', [[90, 1000]])
        ])
        features.length.should.equal(1)
        features[0].geometry.should.deep.equal({
          type: 'Point',
          coordinates: [-70.5, 40]
        })
      })

      it('treats a sector with out of range bearings as a point', () => {
        const features = featuresOf([sector(-70.5, 40, 5000, 511, 511)])
        features.length.should.equal(1)
        features[0].geometry.should.deep.equal({
          type: 'Point',
          coordinates: [-70.5, 40]
        })
      })

      it('treats a rectangle without size or with an out of range orientation as a point', () => {
        featuresOf([
          rectangle(-70.5, 40, 0, 0, 0),
          rectangle(-70.6, 40, 100, 100, 400)
        ])
          .map((feature: any) => feature.geometry)
          .should.deep.equal([
            { type: 'Point', coordinates: [-70.5, 40] },
            { type: 'Point', coordinates: [-70.6, 40] }
          ])
      })

      it('draws a rectangle without height as a line', () => {
        const [line] = featuresOf([rectangle(-70.5, 40, 100, 0, 0)])
        line.geometry.type.should.equal('LineString')
        line.geometry.coordinates.length.should.equal(2)
        line.geometry.coordinates[0].should.deep.equal([-70.5, 40])
        line.geometry.coordinates[1][1].should.equal(40)
      })

      it('winds circle, sector and polygon rings counterclockwise', () => {
        const features = featuresOf([
          circle(-70.5, 40, 1000),
          sector(-70.5, 41, 1000, 0, 90),
          circle(-70.5, 42, 0),
          // clockwise: north, then east, then back south
          relativePoints('polygon', [
            [0, 1000],
            [90, 1000]
          ])
        ])
        features.length.should.equal(3)
        features.forEach((feature: any) => {
          feature.geometry.type.should.equal('Polygon')
          const ring = feature.geometry.coordinates[0]
          ring[0].should.deep.equal(ring[ring.length - 1])
          signedArea(ring).should.be.above(0)
        })
      })

      it('rounds coordinates to 6 decimals', () => {
        const features = featuresOf([
          circle(-70.5, 40, 1000),
          circle(-70.5, 42, 0),
          relativePoints('polyline', [[33, 1234]])
        ])
        const coordinates = [
          ...features[0].geometry.coordinates[0],
          ...features[1].geometry.coordinates
        ].flat()
        coordinates.length.should.be.above(10)
        coordinates.forEach((value: number) =>
          value.should.equal(Math.round(value * 1e6) / 1e6)
        )
      })
    })

    it('does not read FI 22 of another DAC as an area notice', () => {
      // ggencoder does not decode DAC 2 FI 22, so it is dropped like any
      // other unknown binary broadcast
      const header = aivdm([
        ...binaryBroadcastHeader(3669739, 2, 22),
        ...noticeHeader({ type: 126 })
      ])
      should.equal(parseAll([header]), null)
    })

    it('drops a notice with a reserved sub-area shape', () => {
      should.equal(
        parseAll([
          imoAreaNotice({
            linkId: 29,
            type: 126,
            subareas: [circle(-70.5, 40, 0), reservedShape]
          })
        ]),
        null
      )
    })

    it('drops a notice cut short inside its header', () => {
      should.equal(
        parseAll([
          aivdm([
            ...binaryBroadcastHeader(3669739, 1, 22),
            ...noticeHeader({ type: 126 }).slice(0, 3)
          ])
        ]),
        null
      )
    })
  })

  it('virtual aton converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,E02E340W6@1WPab3bPa200000000:uoH?9Ur000003v010,4*5C\n'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'virtual'
    )!.value.should.equal(true)
  })

  it('imo conerts ok', () => {
    const parser = new Parser()
    let delta = parser.parse(
      '!AIVDM,2,1,9,A,54hi<240?JU9`L<f220l4T@DhhF222222222220U5HD2:40Ht90000000000,0*60'
    ) as any
    should.equal(delta, null)

    delta = parser.parse('!AIVDM,2,2,9,A,00000000002,2*2F') as any

    delta.context.should.equal('vessels.urn:mrn:imo:mmsi:319573000')
    delta.updates[0]!.values.filter(
      (pathValue: any) => pathValue.path === ''
    )[3].value.registrations.imo.should.equal('IMO 1010258')
  })

  it('meteo single sentence converts ok', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,8@2R5Ph0GhOCT1a2VvkrgwvlFR06EuOwgqrqwnSwe7wvlOwwsAwwnSGmwvwt,0*40'
    ) as any
    delta.context.should.equal('meteo.urn:mrn:imo:mmsi:002655619:366097')
    const currentYear = new Date().getFullYear()
    const currentMonth = ('00' + (new Date().getMonth() + 1)).slice(-2)
    const output = [
      ['environment.water.level', -0.17],
      ['environment.water.levelTendency', 'steady'],
      ['environment.water.levelTendencyValue', 0],
      ['environment.date', `${currentYear}-${currentMonth}-22T15:42:00.000Z`]
    ]
    output.forEach(([path, value]: any) =>
      delta.updates[0]!.values.find(
        (pathValue: any) => pathValue.path === path
      )!.value.should.equal(value)
    )
  })

  it('meteo salinity converts per mille to a ratio', () => {
    const delta = new Parser().parse(
      '!AIVDM,1,1,,A,8@2R5Ph0GhOCT1a2VvkrgwvlFR06EuOwgqrqwnSwe7wvlOwwsAwwnSGmuNwt,0*7A'
    ) as any
    delta.updates[0]!.values.find(
      (pathValue: any) => pathValue.path === 'environment.water.salinity'
    )!.value.should.be.closeTo(0.035, 0.0001)
  })

  it('meteo dual sentence converts ok', () => {
    const meteoSentences = [
      '!AIVDM,2,1,4,A,8@2R5Ph0GhENJAb8wnScjAJ:AB06EuOwgwl?wnSwe7wvlOwwsAwwnSGm,0*15',
      '!AIVDM,2,2,4,A,wvwt,0*10'
    ]
    const parser = new Parser()
    let delta = parser.parse(meteoSentences[0]!) as any
    should.equal(delta, null)
    delta = parser.parse(meteoSentences[1]!) as any
    delta.context.should.equal('meteo.urn:mrn:imo:mmsi:002655619:967728')
    delta.updates[0]!.values[3]!.value.longitude.should.equal(11.7283)
    delta.updates[0]!.values[3]!.value.latitude.should.equal(57.9669)
    const currentYear = new Date().getFullYear()
    const currentMonth = ('00' + (new Date().getMonth() + 1)).slice(-2)
    const output = [
      ['sensors.ais.designatedAreaCode', 1],
      ['sensors.ais.functionalId', 31],
      ['environment.wind.averageSpeed', 9.26],
      ['environment.wind.gust', 11.32],
      ['environment.wind.directionTrue', 4.817108736604238],
      ['environment.wind.gustDirectionTrue', 4.817108736604238],
      ['environment.date', `${currentYear}-${currentMonth}-20T14:47:00.000Z`]
    ]
    output.forEach(([path, value]: any) =>
      delta.updates[0]!.values.find(
        (pathValue: any) => pathValue.path === path
      )!.value.should.equal(value)
    )
  })
})
