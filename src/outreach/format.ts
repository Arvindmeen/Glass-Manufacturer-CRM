/** Mon–Sun labels in the UI language, ISO numbering (1 = Monday). */
export function weekdayLabels(locale: string) {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  // 2024-01-01 was a Monday.
  return [1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: String(d), label: fmt.format(new Date(Date.UTC(2024, 0, d, 12))) }))
}
