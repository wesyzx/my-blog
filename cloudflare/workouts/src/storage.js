import { publishMainland } from '../../../ops/obsidian-publisher/mainland-publication.mjs'
import { buildRoutesSnapshot, buildSnapshot } from './domain.js'

const UPSERT_SQL = `
  INSERT INTO activities (
    id, source, source_activity_id, type, started_at, local_date,
    distance_meters, duration_seconds, elevation_gain_meters,
    pace_seconds_per_km, active_energy_kcal, average_heart_rate_bpm,
    max_heart_rate_bpm, average_cadence_rpm, route_polyline, updated_at, source_type,
    flights_climbed, steps_climbed
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

function updateAssignments(activity) {
  const provided = new Set(activity.providedFields)
  const updates = ['started_at = excluded.started_at', 'updated_at = excluded.updated_at']
  const columns = {
    sourceType: 'source_type',
    localDate: 'local_date',
    distanceMeters: 'distance_meters',
    durationSeconds: 'duration_seconds',
    elevationGainMeters: 'elevation_gain_meters',
    route: 'route_polyline',
  }
  for (const [field, column] of Object.entries(columns)) {
    if (provided.has(field)) updates.push(`${column} = excluded.${column}`)
  }
  if (provided.has('type') || provided.has('distanceMeters')) {
    const type = provided.has('type') ? 'excluded.type' : 'activities.type'
    const distance = provided.has('distanceMeters') ? 'excluded.distance_meters' : 'activities.distance_meters'
    updates.push(`type = CASE WHEN ${type} IN ('Walk', 'Hike') THEN CASE WHEN ${distance} >= 5000 THEN 'Hike' ELSE 'Walk' END ELSE ${type} END`)
  }
  for (const column of ['active_energy_kcal', 'average_heart_rate_bpm', 'max_heart_rate_bpm', 'average_cadence_rpm', 'flights_climbed', 'steps_climbed']) {
    updates.push(`${column} = COALESCE(excluded.${column}, activities.${column})`)
  }

  if (provided.has('pace')) {
    updates.push('pace_seconds_per_km = excluded.pace_seconds_per_km')
  } else if (provided.has('distanceMeters') || provided.has('durationSeconds')) {
    // Recalculate using the retained distance/duration when only one is sent.
    const distance = provided.has('distanceMeters') ? 'excluded.distance_meters' : 'activities.distance_meters'
    const duration = provided.has('durationSeconds') ? 'excluded.duration_seconds' : 'activities.duration_seconds'
    updates.push(`pace_seconds_per_km = CASE WHEN ${distance} > 0 AND ${duration} > 0 THEN ${duration} / (${distance} / 1000.0) ELSE NULL END`)
  }
  return updates.join(', ')
}

function chunks(items, size) {
  const result = []
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size))
  return result
}

export async function upsertActivities(db, activities) {
  for (const batch of chunks(activities, 50)) {
    await db.batch(batch.map((activity) => db.prepare(`${UPSERT_SQL} ON CONFLICT(id) DO UPDATE SET ${updateAssignments(activity)}`).bind(
      activity.id,
      activity.source,
      activity.sourceActivityId,
      activity.type,
      activity.startedAt,
      activity.localDate,
      activity.distanceMeters,
      activity.durationSeconds,
      activity.elevationGainMeters,
      activity.pace ?? null,
      activity.activeEnergyKcal ?? null,
      activity.averageHeartRateBpm ?? null,
      activity.maxHeartRateBpm ?? null,
      activity.averageCadenceRpm ?? null,
      activity.route ?? null,
      activity.updatedAt,
      activity.sourceType,
      activity.flightsClimbed ?? null,
      activity.stepsClimbed ?? null,
    )))
  }
  return activities.length
}

export async function getCursor(db, source) {
  const row = await db.prepare('SELECT cursor FROM sync_cursors WHERE source = ?').bind(source).first()
  return row?.cursor || null
}

/**
 * Locate the workout a GPX file belongs to. Exports do not carry the HealthKit
 * UUID, so the caller either names the workout or supplies the track start time.
 */
export async function findActivityForRoute(db, { source, sourceActivityId, startedAt, toleranceSeconds = 300 }) {
  if (sourceActivityId) {
    return await db.prepare(`
      SELECT id, source_activity_id AS sourceActivityId, started_at AS startedAt,
             distance_meters AS distanceMeters, elevation_gain_meters AS elevationGainMeters,
             route_polyline AS route
      FROM activities WHERE source = ? AND source_activity_id = ?
    `).bind(source, sourceActivityId).first() ?? null
  }
  if (!startedAt) return null

  const center = new Date(startedAt).getTime()
  if (!Number.isFinite(center)) return null
  const from = new Date(center - toleranceSeconds * 1000).toISOString()
  const to = new Date(center + toleranceSeconds * 1000).toISOString()
  return await db.prepare(`
    SELECT id, source_activity_id AS sourceActivityId, started_at AS startedAt,
           distance_meters AS distanceMeters, elevation_gain_meters AS elevationGainMeters,
           route_polyline AS route
    FROM activities WHERE source = ? AND started_at BETWEEN ? AND ?
    ORDER BY ABS(julianday(started_at) - julianday(?)) LIMIT 1
  `).bind(source, from, to, startedAt).first() ?? null
}

/**
 * Attach a decoded track to an existing workout. Summary metrics already
 * measured by Apple Health win; GPX values only fill genuine gaps.
 */
export async function attachRoute(db, activity, route) {
  const distance = activity.distanceMeters > 0 ? activity.distanceMeters : route.distanceMeters
  const elevation = activity.elevationGainMeters > 0 ? activity.elevationGainMeters : route.elevationGainMeters
  await db.prepare(`
    UPDATE activities SET
      route_polyline = ?,
      distance_meters = ?,
      elevation_gain_meters = ?,
      type = CASE WHEN type IN ('Walk', 'Hike') THEN CASE WHEN ? >= 5000 THEN 'Hike' ELSE 'Walk' END ELSE type END,
      pace_seconds_per_km = CASE WHEN ? > 0 THEN duration_seconds / (? / 1000.0) ELSE pace_seconds_per_km END,
      updated_at = ?
    WHERE id = ?
  `).bind(route.polyline, distance, elevation, distance, distance, distance, new Date().toISOString(), activity.id).run()
  return { distanceMeters: distance, elevationGainMeters: elevation }
}

export async function recordSync(db, source, { cursor = null, status, error = null, syncedAt = new Date().toISOString() }) {
  await db.prepare(`
    INSERT INTO sync_cursors (source, cursor, last_synced_at, status, last_error)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(source) DO UPDATE SET
      cursor = COALESCE(excluded.cursor, sync_cursors.cursor),
      last_synced_at = excluded.last_synced_at,
      status = excluded.status,
      last_error = excluded.last_error
  `).bind(source, cursor, syncedAt, status, error).run()
}

async function loadActivities(db) {
  const result = await db.prepare(`
    SELECT
      id,
      source,
      source_activity_id AS sourceActivityId,
      source_type AS sourceType,
      type,
      started_at AS startedAt,
      local_date AS localDate,
      distance_meters AS distanceMeters,
      duration_seconds AS durationSeconds,
      elevation_gain_meters AS elevationGainMeters,
      flights_climbed AS flightsClimbed,
      steps_climbed AS stepsClimbed,
      pace_seconds_per_km AS pace,
      active_energy_kcal AS activeEnergyKcal,
      average_heart_rate_bpm AS averageHeartRateBpm,
      max_heart_rate_bpm AS maxHeartRateBpm,
      average_cadence_rpm AS averageCadenceRpm,
      route_polyline AS route,
      updated_at AS updatedAt
    FROM activities
    ORDER BY started_at DESC
    LIMIT 10000
  `).all()
  if (result.success === false || !Array.isArray(result.results)) throw new Error('Workout query failed')
  return result.results
}

export async function createAndStoreSnapshot(env, now = new Date()) {
  const activities = await loadActivities(env.DB)
  const snapshot = buildSnapshot(activities, now)
  const routesSnapshot = buildRoutesSnapshot(activities, now)
  const body = JSON.stringify(snapshot)
  const routesBody = JSON.stringify(routesSnapshot)
  const metadata = {
    httpMetadata: {
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400',
    },
    customMetadata: { lastUpdated: snapshot.lastUpdated, schemaVersion: String(snapshot.schemaVersion) },
  }
  const stored = await env.SNAPSHOTS.put(env.SNAPSHOT_KEY || 'v1/workouts.json', body, metadata)
  const routesStored = await env.SNAPSHOTS.put(env.ROUTES_SNAPSHOT_KEY || 'v1/routes.json', routesBody, {
    ...metadata,
    customMetadata: { lastUpdated: routesSnapshot.lastUpdated, schemaVersion: String(routesSnapshot.schemaVersion) },
  })
  if (stored && routesStored && env.MAINLAND_PUBLICATION_SECRET?.trim()) {
    await sendSnapshot(env, snapshot, 'immediate')
  }
  return { ...snapshot, routes: routesSnapshot.routes }
}

function snapshotVersion(snapshot) {
  const version = Date.parse(snapshot?.lastUpdated)
  if (typeof snapshot?.lastUpdated !== 'string' || !(version > 0) ||
      snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.activities) ||
      !Array.isArray(snapshot.heatmap) || !snapshot.summary ||
      typeof snapshot.summary !== 'object' || Array.isArray(snapshot.summary)) {
    throw new Error('Invalid workout snapshot')
  }
  return version
}

const activityFields = [
  'id', 'type', 'startedAt', 'distanceMeters', 'durationSeconds', 'elevationGainMeters',
  'flightsClimbed', 'stepsClimbed', 'pace', 'activeEnergyKcal', 'averageHeartRateBpm',
  'maxHeartRateBpm', 'averageCadenceRpm',
]

const summaryFields = [
  'year', 'totalActivities', 'totalDistanceMeters', 'totalDurationSeconds',
  'totalElevationGainMeters', 'totalActiveEnergyKcal', 'activeEnergyActivityCount',
]

function publicMetrics(record, fields) {
  const metrics = {}
  for (const field of fields) {
    const value = record[field]
    if (typeof value === 'string' || Number.isFinite(value)) metrics[field] = value
  }
  return metrics
}

// Both delivery paths use the original generation time, including for empty withdrawals.
async function sendSnapshot(env, snapshot, phase) {
  try {
    const version = snapshotVersion(snapshot)
    const { schemaVersion, lastUpdated } = snapshot
    const summary = Object.fromEntries(Object.entries(snapshot.summary).map(([year, totals]) => {
      if (!/^\d{4}$/.test(year)) throw new Error('Invalid summary year')
      return [year, publicMetrics(totals, summaryFields)]
    }))
    const heatmap = snapshot.heatmap.map(day => publicMetrics(day, ['date', 'activityCount', 'distanceMeters']))
    const activities = snapshot.activities.map(activity => publicMetrics(activity, activityFields))
    const payload = { schemaVersion, lastUpdated, summary, heatmap, activities }
    const result = await publishMainland('workouts', payload, version, { env })
    if (!result.ok && result.reason !== 'stale_version') {
      console.warn('Mainland workouts', phase, result.reason, result.status ?? 0)
    }
  } catch {
    console.warn('Mainland workouts', phase, 'invalid_snapshot')
  }
}

async function publishedVersion() {
  const response = await fetch('https://guanyan.me/kv-content/workouts?published=1', {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { Accept: 'application/json' },
  })
  if (response.status === 404 && (await response.json())?.error === 'not_published') return 0
  if (response.status !== 200 || response.headers.get('x-edge-kv') !== 'published') {
    throw Object.assign(new Error('Publication unavailable'), { status: response.status })
  }
  return snapshotVersion(await response.json())
}

export async function retryMainlandPublication(env) {
  if (!env.MAINLAND_PUBLICATION_SECRET?.trim()) return
  let stage = 'published_read'
  try {
    const published = await publishedVersion()
    stage = 'r2_head'
    const key = env.SNAPSHOT_KEY || 'v1/workouts.json'
    // Skip downloading polylines on the common, already-current path.
    const head = await env.SNAPSHOTS.head(key)
    if (!head || Date.parse(head.customMetadata?.lastUpdated) <= published) return
    stage = 'r2_get'
    const object = await env.SNAPSHOTS.get(key)
    if (!object) return
    const snapshot = await object.json()
    if (snapshotVersion(snapshot) <= published) return
    await sendSnapshot(env, snapshot, 'retry')
  } catch (error) {
    const kind = ['TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(error?.name) ? error.name : 'invalid_response'
    console.warn('Mainland workouts', 'retry', stage, kind, Number(error?.status) || 0)
  }
}
