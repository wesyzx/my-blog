import { getWorkoutsData, workoutSnapshotResponse } from '@/lib/workouts'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return workoutSnapshotResponse(await getWorkoutsData(), request, 'workouts')
}
