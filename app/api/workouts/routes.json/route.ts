import { getWorkoutRoutes, workoutSnapshotResponse } from '@/lib/workouts'

export const dynamic = 'force-dynamic'

export async function GET() {
  return workoutSnapshotResponse(await getWorkoutRoutes())
}
