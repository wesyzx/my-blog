import {
  MAX_SHELF_COVER_BYTES, MAX_SHELF_SNAPSHOT_BYTES, SHELF_DIGEST, SHELF_MEDIA_PATH, SHELF_SNAPSHOT_PATH,
  parseShelfSnapshot, shelfCoverType, shelfMediaIds,
} from '../../lib/shelf-contract.mjs'
import { snapshotWorker } from '../snapshot-worker.mjs'

export default snapshotWorker({
  bucketBinding: ['MEDIA_BUCKET', 'SHELF_BUCKET'],
  tokenBinding: 'SHELF_PUBLISH_TOKEN',
  snapshotPath: SHELF_SNAPSHOT_PATH,
  mediaPath: SHELF_MEDIA_PATH,
  digestPattern: SHELF_DIGEST,
  snapshotLimit: MAX_SHELF_SNAPSHOT_BYTES,
  mediaLimit: MAX_SHELF_COVER_BYTES,
  parseSnapshot: parseShelfSnapshot,
  mediaIds: shelfMediaIds,
  mediaType: shelfCoverType,
  // 封面按内容哈希寻址，同一地址的内容永远不会变，可以长缓存。
  mediaHeaders: () => ({ 'Cache-Control': 'public, max-age=31536000, immutable' }),
  revisionPayload: (snapshot) => snapshot.items,
  storageError: 'Shelf storage unavailable',
})
