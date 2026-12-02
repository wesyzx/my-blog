import {
  MAX_SAY_IMAGE_BYTES, MAX_SAY_SNAPSHOT_BYTES, SAY_DIGEST, SAY_MEDIA_PATH, SAY_SNAPSHOT_PATH,
  parseSaySnapshot, sayImageType, sayMediaIds,
} from '../../lib/say-contract.mjs'
import { snapshotWorker } from '../snapshot-worker.mjs'

export default snapshotWorker({
  bucketBinding: 'SAY_BUCKET',
  tokenBinding: 'SAY_PUBLISH_TOKEN',
  snapshotPath: SAY_SNAPSHOT_PATH,
  mediaPath: SAY_MEDIA_PATH,
  digestPattern: SAY_DIGEST,
  snapshotLimit: MAX_SAY_SNAPSHOT_BYTES,
  mediaLimit: MAX_SAY_IMAGE_BYTES,
  parseSnapshot: parseSaySnapshot,
  mediaIds: sayMediaIds,
  mediaType: sayImageType,
  storageError: 'Say storage unavailable',
})
