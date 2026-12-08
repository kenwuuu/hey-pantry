import { useEffect, useState } from 'react'
import { HISTORY_CAPACITY, history, type HistoryColumn } from '../../state/history'

/** Latest history values for the given columns, refreshed at `hz`. */
export function useLatest(cols: HistoryColumn[], hz = 6): Record<string, number> {
  const [v, setV] = useState<Record<string, number>>({})
  const key = cols.join(',')
  useEffect(() => {
    const id = setInterval(() => {
      if (!history.size) return
      const i = (history.head - 1 + HISTORY_CAPACITY) % HISTORY_CAPACITY
      setV(Object.fromEntries(key.split(',').map((c) => [c, history.cols[c as HistoryColumn][i]])))
    }, 1000 / hz)
    return () => clearInterval(id)
  }, [key, hz])
  return v
}
