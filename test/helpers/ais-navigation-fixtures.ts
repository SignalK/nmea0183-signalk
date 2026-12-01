// Synthetic AIS messages packed using ITU-R M.1371 bit layouts.
// Valid: 10 knots / 90 degree course and heading; unavailable: 1023/3600/511.
export default [
  {
    kind: 1,
    valid: '!AIVDM,1,1,,A,11mg=5@P1T099t0LW3P3Q2l00000,0*51',
    invalid: '!AIVDM,1,1,,A,11mg=5@P?w099t0LW3P>4?v00000,0*03',
    zero: '!AIVDM,1,1,,A,11mg=5@P00099t0LW3P000000000,0*08',
    headingOnly: '!AIVDM,1,1,,A,11mg=5@P1T099t0LW3P3Q?v00000,0*46'
  },
  {
    kind: 2,
    valid: '!AIVDM,1,1,,A,21mg=5@P1T099t0LW3P3Q2l00000,0*52',
    invalid: '!AIVDM,1,1,,A,21mg=5@P?w099t0LW3P>4?v00000,0*00',
    zero: '!AIVDM,1,1,,A,21mg=5@P00099t0LW3P000000000,0*0B',
    headingOnly: '!AIVDM,1,1,,A,21mg=5@P1T099t0LW3P3Q?v00000,0*45'
  },
  {
    kind: 3,
    valid: '!AIVDM,1,1,,A,31mg=5@P1T099t0LW3P3Q2l00000,0*53',
    invalid: '!AIVDM,1,1,,A,31mg=5@P?w099t0LW3P>4?v00000,0*01',
    zero: '!AIVDM,1,1,,A,31mg=5@P00099t0LW3P000000000,0*0A',
    headingOnly: '!AIVDM,1,1,,A,31mg=5@P1T099t0LW3P3Q?v00000,0*44'
  },
  {
    kind: 18,
    valid: '!AIVDM,1,1,,A,B1mg=5@0I02BO079hp0p@e000000,0*22',
    invalid: '!AIVDM,1,1,,A,B1mg=5@3wh2BO079hp3Q3wP00000,0*64',
    zero: '!AIVDM,1,1,,A,B1mg=5@0002BO079hp0000000000,0*3E',
    headingOnly: '!AIVDM,1,1,,A,B1mg=5@0I02BO079hp0pCwP00000,0*53'
  },
  {
    kind: 19,
    valid:
      '!AIVDM,1,1,,A,C1mg=5@0I02BO079hp0p@e000000000000000000000000000000,0*23',
    invalid:
      '!AIVDM,1,1,,A,C1mg=5@3wh2BO079hp3Q3wP00000000000000000000000000000,0*65',
    zero: '!AIVDM,1,1,,A,C1mg=5@0002BO079hp0000000000000000000000000000000000,0*3F',
    headingOnly:
      '!AIVDM,1,1,,A,C1mg=5@0I02BO079hp0pCwP00000000000000000000000000000,0*52'
  }
] as const
