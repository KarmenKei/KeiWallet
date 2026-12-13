export const program = {
  '2026-12-19': {
    title: 'First Light',
    description: 'Three student songwriters open the series with original songs on acoustic guitar. Between sets, each shares the voice memo that started a song.',
  },
  '2026-12-26': {
    title: 'Winter Duets',
    description: 'Pairs of singers trade verses on winter ballads with piano and cello. The audience picks the closing duet from a shortlist at the door.',
  },
  '2027-01-02': {
    title: 'New Year, New Sounds',
    description: 'A morin khuur joins fingerstyle guitar and hand percussion for a set of Mongolian folk melodies reimagined by the campus ensemble.',
  },
  '2027-01-09': {
    title: 'The Midnight Session',
    description: 'The student jazz trio brings upright bass, brushed drums and warm vocals to the finale. Guest singers from the first three weeks return for one last chorus.',
  },
}
export const shows = Object.keys(program)

export function formatShow(date) {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(date + 'T12:00:00Z'))
}
