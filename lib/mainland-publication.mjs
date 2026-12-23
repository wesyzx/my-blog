import { createHmac, timingSafeEqual } from 'node:crypto'
import { parsePostsSnapshot } from './posts-contract.mjs'
import { parseSaySnapshot } from './say-contract.mjs'
import { parseShelfSnapshot } from './shelf-contract.mjs'
import { WORKOUT_LABELS } from './workout-types.mjs'
import { readLimited } from './read-limited.mjs'

const limit = 1024 * 1024
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const metric = value => Number.isFinite(value) && value >= 0
const count = value => Number.isSafeInteger(value) && value >= 0

// Reject fields that tolerant readers would silently discard before rendering.
function publicFields(input, parsed) {
  if (input === parsed) return true
  if (!input || !parsed || typeof input !== 'object' || typeof parsed !== 'object') return false
  return Object.keys(input).every(key => Object.hasOwn(parsed, key) && publicFields(input[key], parsed[key]))
}

const only = (record, fields) => Object.keys(record).every(key => fields.includes(key))
const optionalMetrics = ['flightsClimbed', 'stepsClimbed', 'pace', 'activeEnergyKcal',
  'averageHeartRateBpm', 'maxHeartRateBpm', 'averageCadenceRpm']

// The public snapshot contains only the latest 50 activities, but all years.
function validWorkouts(data) {
  if (!only(data, ['schemaVersion', 'lastUpdated', 'summary', 'activities', 'heatmap']) ||
      data.schemaVersion !== 1 || !timestamp(data.lastUpdated) || !object(data.summary) ||
      !Array.isArray(data.activities) || !Array.isArray(data.heatmap)) return false
  const ids = new Set()
  const dates = new Set()
  return Object.entries(data.summary).every(([year, s]) =>
    object(s) && only(s, ['year', 'totalActivities', 'totalDistanceMeters', 'totalDurationSeconds',
      'totalElevationGainMeters', 'totalActiveEnergyKcal', 'activeEnergyActivityCount']) &&
    Number.isInteger(s.year) && String(s.year) === year && s.year >= 2000 && s.year <= 2200 &&
    count(s.totalActivities) && metric(s.totalDistanceMeters) && metric(s.totalDurationSeconds) &&
    metric(s.totalElevationGainMeters) && (s.totalActiveEnergyKcal === undefined || metric(s.totalActiveEnergyKcal)) &&
    (s.activeEnergyActivityCount === undefined || count(s.activeEnergyActivityCount))) &&
    data.heatmap.every(day => {
      if (!object(day) || !only(day, ['date', 'activityCount', 'distanceMeters']) ||
           !timestamp(day.date) || new Date(day.date).toISOString().slice(0, 10) !== day.date ||
          dates.has(day.date) || !count(day.activityCount) || (day.distanceMeters !== undefined && !metric(day.distanceMeters))) return false
      dates.add(day.date)
      return true
    }) && data.activities.every(a => {
      if (!object(a) || !(typeof a.id === 'string' && a.id.trim() || Number.isSafeInteger(a.id)) ||
          ids.has(String(a.id)) || typeof a.type !== 'string' || !Object.hasOwn(WORKOUT_LABELS, a.type) ||
          !timestamp(a.startedAt) || !metric(a.distanceMeters) || !metric(a.durationSeconds) ||
          !metric(a.elevationGainMeters) || !only(a, ['id', 'type', 'startedAt', 'distanceMeters',
            'durationSeconds', 'elevationGainMeters', ...optionalMetrics])) return false
      ids.add(String(a.id))
      return optionalMetrics.every(key => a[key] === undefined || metric(a[key]))
    })
}

const validators = { posts: parsePostsSnapshot, say: parseSaySnapshot,
  media: data => timestamp(data.syncedAt) && parseShelfSnapshot(data), workouts: data => validWorkouts(data) && data }

function reply(status, body = { ok: false }) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function publishMainland(request, secret, invalidate) {
  if (!secret?.trim()) return reply(503)
  const expected = Buffer.from('Bearer ' + secret)
  const supplied = Buffer.from(request.headers.get('authorization') || '')
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return reply(401)
  if (!request.body) return reply(400)
  let body, resource, version
  try {
    const bytes = await readLimited(request, limit)
    if (!bytes) return reply(413)
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!object(input) || Object.keys(input).length !== 3) return reply(400)
    const { snapshot } = input
    resource = input.resource
    version = input.version
    if (typeof resource !== 'string' || !Object.hasOwn(validators, resource) ||
        !Number.isSafeInteger(version) || version <= 0 || !object(snapshot) ||
        !publicFields(snapshot, validators[resource](snapshot))) return reply(400)
    // Stable object ordering makes retries independent of JSON key order.
    body = JSON.stringify(input, (_, value) => {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error()
      return object(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value
    })
    if (Buffer.byteLength(body) >= limit) return reply(413)
  } catch { return reply(400) }

  try {
    const signature = createHmac('sha256', secret).update(body).digest('hex')
    const response = await fetch('https://guanyan.me/kv-content/' + resource, {
      method: 'PUT', body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-Publication-Signature': signature },
    })
    if (!response.ok) {
      await response.body?.cancel()
      return reply([409, 413].includes(response.status) ? response.status : 502)
    }
    const bytes = await readLimited(response, 1024)
    const ack = bytes && JSON.parse(new TextDecoder().decode(bytes))
    if (ack?.ok !== true || ack.version !== version) return reply(502)
    invalidate()
    return reply(200, { ok: true, version })
  } catch { return reply(502) }
}
