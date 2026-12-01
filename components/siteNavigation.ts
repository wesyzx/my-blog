import type { IconName } from './Icon'
import { isSectionVisible } from '@/lib/site-visibility'

interface SiteNavItem {
  label: string
  href: string
  icon: IconName
}

/** 首页侧栏、内页顶栏与移动菜单共用同一套栏目。 */
const ALL_SITE_NAV_ITEMS: SiteNavItem[] = [
  { label: '首页', href: '/', icon: 'orbit' },
  { label: '博文', href: '/posts', icon: 'post' },
  { label: '说说', href: '/say', icon: 'message' },
  { label: '相册', href: '/gallery', icon: 'gallery' },
  { label: '美食', href: '/food', icon: 'food' },
  { label: '运动', href: '/workouts', icon: 'activity' },
  { label: '书影音', href: '/shelf', icon: 'shelf' },
  { label: '留言', href: '/message', icon: 'message' },
  { label: '归档', href: '/archive', icon: 'calendar' },
  { label: '关于', href: '/about', icon: 'about' },
]

export const SITE_NAV_ITEMS = ALL_SITE_NAV_ITEMS.filter((item) => isSectionVisible(item.href))
