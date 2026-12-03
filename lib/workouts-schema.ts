// Shared normalization for the public workouts snapshots.
import { normalizeWorkoutType } from './workout-types.mjs'

export interface NormalizedActivity {
  id: string
  type: 'Run' | 'Ride' | 'Swim' | 'Hike' | 'Walk' | 'Stairs' | 'Stretch' | 'JumpRope' | 'Workout'
  startedAt: string
  distanceMeters: number
  durationSeconds: number
  elevationGainMeters: number
  flightsClimbed?: number
  stepsClimbed?: number
  pace?: number
  activeEnergyKcal?: number
  averageHeartRateBpm?: number
  maxHeartRateBpm?: number
  averageCadenceRpm?: number
  route?: string
}

export interface NormalizedRouteActivity extends Omit<NormalizedActivity, 'route'> {
  route: string
}

interface YearlySummary {
  year: number
  totalActivities: number
  totalDistanceMeters: number
  totalDurationSeconds: number
  totalElevationGainMeters: number
  totalActiveEnergyKcal?: number
  activeEnergyActivityCount?: number
}

export interface HeatmapNode {
  date: string
  activityCount: number
  distanceMeters?: number
}

export interface WorkoutsDataContract {
  schemaVersion: 1
  lastUpdated: string
  summary: Record<string, YearlySummary>
  heatmap: HeatmapNode[]
  activities: NormalizedActivity[]
}

interface RoutesDataContract {
  schemaVersion: 1
  lastUpdated: string
  routes: NormalizedRouteActivity[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function optionalNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

// The Worker omits unmeasured fields, but older snapshots and D1 nulls can
// still arrive as `null`; treat anything non-numeric as "not measured".
function optionalPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function normalizeActivityRecord(item: unknown): NormalizedActivity | null {
  if (!isRecord(item) || (typeof item.id !== 'string' && typeof item.id !== 'number') || typeof item.startedAt !== 'string') return null
  if (Number.isNaN(new Date(item.startedAt).getTime())) return null

  const distanceMeters = nonNegativeNumber(item.distanceMeters)
  const type = normalizeWorkoutType(item.type, distanceMeters) as NormalizedActivity['type']
  return {
    id: String(item.id),
    type,
    startedAt: item.startedAt,
    distanceMeters,
    durationSeconds: nonNegativeNumber(item.durationSeconds),
    elevationGainMeters: nonNegativeNumber(item.elevationGainMeters),
    flightsClimbed: optionalPositiveNumber(item.flightsClimbed),
    stepsClimbed: optionalPositiveNumber(item.stepsClimbed),
    pace: optionalPositiveNumber(item.pace),
    activeEnergyKcal: optionalNonNegativeNumber(item.activeEnergyKcal),
    averageHeartRateBpm: optionalPositiveNumber(item.averageHeartRateBpm),
    maxHeartRateBpm: optionalPositiveNumber(item.maxHeartRateBpm),
    averageCadenceRpm: optionalPositiveNumber(item.averageCadenceRpm),
    route: typeof item.route === 'string' && item.route.length > 0 ? item.route : undefined,
  }
}

export function normalizeWorkoutsData(value: unknown): WorkoutsDataContract | null {
  if (!isRecord(value) || value.schemaVersion !== 1
    || !isRecord(value.summary) || !Array.isArray(value.heatmap) || !Array.isArray(value.activities)) return null

  const activities = value.activities.flatMap<NormalizedActivity>((item) => {
    const activity = normalizeActivityRecord(item)
    return activity ? [activity] : []
  }).sort((left, right) => right.startedAt.localeCompare(left.startedAt))

  const heatmap = value.heatmap.flatMap<HeatmapNode>((item) => {
    if (!isRecord(item) || typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return []
    return [{
      date: item.date,
      activityCount: nonNegativeNumber(item.activityCount),
      distanceMeters: nonNegativeNumber(item.distanceMeters) || undefined,
    }]
  })

  const summary: Record<string, YearlySummary> = {}
  for (const [key, item] of Object.entries(value.summary)) {
    if (!isRecord(item)) continue
    const year = Number(item.year ?? key)
    if (!Number.isInteger(year) || year < 2000 || year > 2200) continue
    summary[String(year)] = {
      year,
      totalActivities: nonNegativeNumber(item.totalActivities),
      totalDistanceMeters: nonNegativeNumber(item.totalDistanceMeters),
      totalDurationSeconds: nonNegativeNumber(item.totalDurationSeconds),
      totalElevationGainMeters: nonNegativeNumber(item.totalElevationGainMeters),
      totalActiveEnergyKcal: optionalNonNegativeNumber(item.totalActiveEnergyKcal),
      activeEnergyActivityCount: optionalNonNegativeNumber(item.activeEnergyActivityCount),
    }
  }

  return {
    schemaVersion: 1,
    lastUpdated: typeof value.lastUpdated === 'string' ? value.lastUpdated : new Date().toISOString(),
    summary,
    heatmap,
    activities,
  }
}

export function normalizeRoutesData(value: unknown): RoutesDataContract | null {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.routes)) return null

  const routes = value.routes.flatMap<NormalizedRouteActivity>((item) => {
    const activity = normalizeActivityRecord(item)
    if (!activity?.route) return []
    return [{ ...activity, route: activity.route }]
  }).sort((left, right) => right.startedAt.localeCompare(left.startedAt))

  return {
    schemaVersion: 1,
    lastUpdated: typeof value.lastUpdated === 'string' ? value.lastUpdated : new Date().toISOString(),
    routes,
  }
}
