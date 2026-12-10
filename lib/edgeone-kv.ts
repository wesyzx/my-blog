import 'server-only'

type EdgeKV = {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<unknown>
}

/** Makers 绑定在运行时以同名全局变量提供；不存在时安全回退到公网 Worker。 */
export function getEdgeKV(name: string): EdgeKV | null {
  const candidate = (globalThis as Record<string, unknown>)[name]
  if (!candidate || typeof candidate !== 'object') return null
  const binding = candidate as Partial<EdgeKV>
  return typeof binding.get === 'function' && typeof binding.put === 'function'
    ? binding as EdgeKV
    : null
}

export async function readEdgeKVJson<T>(kv: EdgeKV, key: string, maxAgeMs: number): Promise<T | null> {
  try {
    const raw = await kv.get(key)
    if (!raw) return null
    const record = JSON.parse(raw) as { fetchedAt?: number; body?: T }
    if (typeof record.fetchedAt !== 'number' || Date.now() - record.fetchedAt > maxAgeMs) return null
    return record.body ?? null
  } catch {
    return null
  }
}

export function writeEdgeKVJson<T>(kv: EdgeKV, key: string, body: T) {
  return kv.put(key, JSON.stringify({ fetchedAt: Date.now(), body })).catch(() => {})
}
