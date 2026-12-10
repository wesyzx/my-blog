async function checkBinding(name, binding, key, env) {
  const directGlobalBound = typeof binding?.get === 'function'
  const result = {
    directGlobalBound,
    globalThisBound: typeof globalThis[name]?.get === 'function',
    envBound: typeof env?.[name]?.get === 'function',
  }

  if (!directGlobalBound) return result

  try {
    result.read = (await binding.get(key)) == null ? 'miss' : 'hit'
  } catch {
    result.read = 'error'
  }
  return result
}

export default async function onRequest({ env }) {
  const [say, workouts] = await Promise.all([
    checkBinding('SAY_KV', typeof SAY_KV === 'undefined' ? undefined : SAY_KV, 'say/snapshot', env),
    checkBinding('WORKOUTS_KV', typeof WORKOUTS_KV === 'undefined' ? undefined : WORKOUTS_KV, 'workouts/snapshot', env),
  ])
  return Response.json({ probe: 'makers-kv-binding-v1', say, workouts }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}
