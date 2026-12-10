import Image from 'next/image'
import type { ShelfItem, ShelfKind } from '@/lib/shelf'
import styles from './Shelf.module.css'

interface ShelfMediaProps {
  items: ShelfItem[]
  kind: ShelfKind
  label: string
  onOpen: (item: ShelfItem) => void
}

function statusLabel(item: ShelfItem) {
  if (item.status === 'done') return '看完'
  if (item.status === 'doing') return '在看'
  return '想看'
}

function rating(item: ShelfItem) {
  if (typeof item.doubanRating !== 'number' || item.doubanRating <= 0) return null
  const filled = Math.round(item.doubanRating / 2)
  return (
    <span className={styles.rating} aria-label={`评分 ${item.doubanRating.toFixed(1)} 分`}>
      <span className={styles.ratingStars} aria-hidden="true">
        {'★'.repeat(filled)}{'☆'.repeat(5 - filled)}
      </span>
      <span>{item.doubanRating.toFixed(1)}</span>
    </span>
  )
}

export default function ShelfMedia({ items, kind, label, onOpen }: ShelfMediaProps) {
  const isAlbum = kind === 'music'
  const rows: ShelfItem[][] = []
  for (let index = 0; index < items.length; index += 3) rows.push(items.slice(index, index + 3))

  if (!items.length) return <div className={styles.empty}>这个分类还没有条目。</div>

  return (
    <div className={`${styles.mediaStage} ${isAlbum ? styles.mediaAlbums : styles.mediaPosters}`}>
      <div className={styles.mediaTrack} role="list" aria-label={`${label}陈列`}>
        {rows.map((row, rowIndex) => (
          <div className={styles.mediaRow} key={`row-${rowIndex}`}>
            {row.map((item) => {
              const subtitle = isAlbum ? item.creator : item.seasonNumber ? `第 ${item.seasonNumber} 季` : ''
              return (
                <button
                  className={styles.mediaItem}
                  key={item.id}
                  type="button"
                  role="listitem"
                  onClick={() => onOpen(item)}
                >
                  <span className={styles.mediaCover}>
                    <span className={styles.mediaArtwork}>
                      {item.cover && (
                        <Image
                          src={item.cover}
                          alt=""
                          fill
                          sizes="(max-width: 560px) 28vw, 160px"
                          draggable={false}
                          onError={(event) => { event.currentTarget.hidden = true }}
                        />
                      )}
                    </span>
                  </span>
                  <span className={styles.mediaTitle}>{item.title}</span>
                  {rating(item)}
                  <span className={styles.mediaSubtitle}>{subtitle || '\u00a0'}</span>
                  <span className={`${styles.statusBadge} ${styles[`status${item.status}`]}`}>{statusLabel(item)}</span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
