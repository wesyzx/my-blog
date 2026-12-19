export function homeReader<T>(load: (fresh?: boolean) => Promise<T>, valid: (data: T) => boolean) {
  type Scope = 'apex' | 'default'
  const pending: Partial<Record<Scope, Promise<T>>> = {}
  const cached: Partial<Record<Scope, { value: T; expires: number }>> = {}
  return async (fresh = false, apexCache = false) => {
    if (fresh || (!apexCache && process.env.EDGEONE_INTERNATIONAL_HOME_CACHE !== '1')) return load(fresh)
    const scope = apexCache ? 'apex' : 'default'
    const start = Date.now()
    const current = cached[scope]
    if (current && start < current.expires) return current.value
    const active = pending[scope]
    if (active) return active

    const task = load(false)
    pending[scope] = task
    try {
      const value = await task
      if (valid(value)) cached[scope] = { value, expires: start + 15_000 }
      return value
    } finally {
      delete pending[scope]
    }
  }
}
