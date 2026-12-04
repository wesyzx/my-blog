'use client'

import type { SayEntry } from '@/lib/say-contract.mjs'
import LiveList from './LiveList'
import SayItem from './SayItem'

export default function SayList() {
  return (
    <LiveList<SayEntry> endpoint="/api/say/list" label="说说" empty="还没有说说。">
      {(entries) => (
        <div className="say-list">
          {entries.map((entry) => <SayItem entry={entry} key={entry.id} />)}
        </div>
      )}
    </LiveList>
  )
}
