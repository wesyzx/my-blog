'use client'

import { useState } from 'react'
import type { SayEntry } from '@/lib/say-contract.mjs'
import LiveList from './LiveList'
import SayItem from './SayItem'

export default function SayList({ useThumbs = false }: { useThumbs?: boolean }) {
  // 同一时间只展开一条：一次只挂一个 Artalk 实例，列表也不会被评论撑得太长
  const [openId, setOpenId] = useState<string | null>(null)
  return (
    <LiveList<SayEntry> endpoint="/api/say/list" label="说说" empty="还没有说说。">
      {(entries) => (
        <div className="say-list">
          {entries.map((entry) => (
            <SayItem
              entry={entry}
              key={entry.id}
              commentsOpen={openId === entry.id}
              onToggleComments={() => setOpenId((current) => (current === entry.id ? null : entry.id))}
              useThumbs={useThumbs}
            />
          ))}
        </div>
      )}
    </LiveList>
  )
}
