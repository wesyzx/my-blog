import Image from 'next/image'
import Link from 'next/link'
import { micromark } from 'micromark'
import { getAboutContent } from '@/lib/about'
import { createPageMetadata } from '@/lib/metadata'
import { AUTHOR_NAME, PROFILE_AVATAR } from '@/lib/site-branding'
import Icon from '@/components/Icon'
import PageHeader from '@/components/PageHeader'

export const metadata = createPageMetadata({ title: '关于', description: `关于轨道之外和 ${AUTHOR_NAME}。`, path: '/about' })

export default function AboutPage() {
  return (
    <div className="page-shell narrow about-page animate-fade-up">
      <PageHeader title="关于" />
      <section className="about-profile">
        <Image className="about-avatar" src={PROFILE_AVATAR} alt="" width={72} height={72} unoptimized fetchPriority="high" />
        <div className="about-author-info">
          <h2>{AUTHOR_NAME}</h2>
          <div className="social-links">
            <Link href="mailto:hello@guanyan.me" aria-label="发送邮件"><Icon name="mail" /></Link>
            <Link href="https://github.com/wesyzx" target="_blank" aria-label="GitHub"><Icon name="github" /></Link>
            <Link href="https://x.com/wesyzx" target="_blank" aria-label="X"><Icon name="x" /></Link>
            <Link href="/rss.xml" aria-label="RSS"><Icon name="rss" /></Link>
          </div>
        </div>
      </section>
      {/* 页头线与 40px 留白已足够断句，这里不再补一条装饰性分割线 */}
      <div className="prose" dangerouslySetInnerHTML={{ __html: micromark(getAboutContent()) }} />
    </div>
  )
}
