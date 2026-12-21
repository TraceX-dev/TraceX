import calendar, {
  type Calendar,
  calendarNameCandidates,
  DEFAULT_CALENDAR_NAME,
  LEGACY_DEFAULT_CALENDAR_NAME,
  preferBuiltInCalendar
} from '..'

describe('calendarNameCandidates', () => {
  it('falls back to the current default name for the legacy one', () => {
    expect(calendarNameCandidates(LEGACY_DEFAULT_CALENDAR_NAME)).toEqual([
      LEGACY_DEFAULT_CALENDAR_NAME,
      DEFAULT_CALENDAR_NAME
    ])
  })

  it('keeps any other name as is', () => {
    expect(calendarNameCandidates(DEFAULT_CALENDAR_NAME)).toEqual([DEFAULT_CALENDAR_NAME])
    expect(calendarNameCandidates('Personal')).toEqual(['Personal'])
    expect(calendarNameCandidates('huly')).toEqual(['huly'])
  })
})

describe('preferBuiltInCalendar', () => {
  const builtIn = { _id: 'b', _class: calendar.class.Calendar } as unknown as Calendar
  const external = { _id: 'e', _class: calendar.class.ExternalCalendar } as unknown as Calendar

  it('keeps a single or empty result as is', () => {
    expect(preferBuiltInCalendar([])).toEqual([])
    expect(preferBuiltInCalendar([external])).toEqual([external])
  })

  it('picks the built-in calendar among same-named external ones', () => {
    expect(preferBuiltInCalendar([external, builtIn, external])).toEqual([builtIn])
  })

  it('stays ambiguous without exactly one built-in calendar', () => {
    expect(preferBuiltInCalendar([external, external])).toHaveLength(2)
    expect(preferBuiltInCalendar([builtIn, builtIn, external])).toHaveLength(3)
  })
})
