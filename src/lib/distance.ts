/** Edit distance, for typos in transcribed names ("Hubr", "Meyer"). */
export function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    // Every index below is inside `row` (length b.length + 1); `?? 0` only satisfies the type checker.
    let prev = row[0] ?? 0
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] ?? 0
      row[j] = Math.min(above + 1, (row[j - 1] ?? 0) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = above
    }
  }
  return row[b.length] ?? 0
}
