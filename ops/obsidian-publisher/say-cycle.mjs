import { SAY_MEDIA_PATH, SAY_SNAPSHOT_PATH, parseSaySnapshot, sayMediaIds } from '../../lib/say-contract.mjs'
import { advanceSnapshot } from './snapshot-cycle.mjs'

const sayPublication = {
  snapshotPath: SAY_SNAPSHOT_PATH,
  mediaPath: SAY_MEDIA_PATH,
  parseSnapshot: parseSaySnapshot,
  mediaIds: sayMediaIds,
}

export function advanceSay(snapshot, staging, options) {
  return advanceSnapshot(snapshot, staging, options, sayPublication)
}
