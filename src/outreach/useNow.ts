import { useEffect, useState } from 'react'

/** Current time, refreshed every `everyMs` (keeps `new Date()` out of render). */
export function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const iv = setInterval(() => setNow(new Date()), everyMs)
    return () => clearInterval(iv)
  }, [everyMs])
  return now
}
