import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { publishMainland } from '../ops/obsidian-publisher/mainland-publication.mjs'

const config = readFileSync(new URL('../cloudflare/workouts/wrangler.jsonc', import.meta.url), 'utf8')
const workoutKey = config.match(/"SNAPSHOT_KEY"\s*:\s*"([^"?]+)"/)[1]
const repair = process.argv.includes('--repair')

async function read(url, published = false) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store' })
  if (!response.ok) throw Error('read HTTP ' + response.status)
  if (published && response.headers.get('x-edge-kv') !== 'published') throw Error('unconfirmed snapshot')
  return response.json()
}

async function check(resource) {
  const target = 'https://guanyan.me/kv-content/' + resource + '?published=1'
  const isWorkout = resource === 'workouts'
  const source = 'https://' + resource + '.215320.xyz/' + (isWorkout ? workoutKey : 'v1/snapshot')
  const [snapshot, current] = await Promise.all([read(source), read(target, true)])
  if (isWorkout) for (const activity of snapshot.activities) delete activity.route
  if (isDeepStrictEqual(snapshot, current)) return console.log(resource, 'matched')
  // Only the original ECS writers know the monotonic version of posts and say.
  const field = isWorkout ? 'lastUpdated' : 'syncedAt'
  const version = Date.parse(snapshot[field])
  if (!repair || !['workouts', 'media'].includes(resource) || !(version > Date.parse(current[field])) || version > Date.now() + 60000) {
    throw Error('snapshot mismatch, refusing to overwrite')
  }
  const result = await publishMainland(resource, snapshot, version)
  if (!result.ok) throw Error([result.reason, result.status].join(' '))
  for (const delay of [2000, 5000, 12000, 25000, 45000]) {
    await new Promise(resolve => setTimeout(resolve, delay))
    if (isDeepStrictEqual(snapshot, await read(target, true))) return console.log(resource, 'repaired and verified')
  }
  throw Error('readback mismatch')
}
await Promise.all(['workouts', 'posts', 'say', 'media'].map(async resource => {
  try { await check(resource) } catch (error) {
    console.error(resource, error.message.slice(0, 100))
    process.exitCode = 1
  }
}))
