export function hiddenOutcomesStorageKey(userId?: string) {
  return `funnelmetry:hidden-outcomes:${userId ?? 'anonymous'}`
}

export function readHiddenOutcomes(key: string): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

export function hiddenOutcomeTimes(entries: Set<string>, sourceId: string) {
  const events = new Map<string, Set<number>>()
  for (const key of entries) {
    try {
      const entry: unknown = JSON.parse(key)
      if (!Array.isArray(entry) || entry[0] !== sourceId ||
          typeof entry[1] !== 'string' || typeof entry[2] !== 'string') continue
      const time = Date.parse(entry[2])
      if (!Number.isFinite(time)) continue
      const times = events.get(entry[1]) ?? new Set<number>()
      times.add(time)
      events.set(entry[1], times)
    } catch {
      // Ignore invalid entries without hiding any database outcomes.
    }
  }
  return [...events].map(([id, times]) => ({ id, times: [...times] }))
}
