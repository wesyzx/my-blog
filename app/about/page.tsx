import Image from 'next/image'
import Link from 'next/link'
import { MDXRemote } from 'next-mdx-remote/rsc'
import { getAboutContent } from '@/lib/about'
import { createPageMetadata } from '@/lib/metadata'
import { AUTHOR_AVATAR, AUTHOR_NAME } from '@/lib/site-branding'
import Icon from '@/components/Icon'
import PageHeader from '@/components/PageHeader'

export const metadata = createPageMetadata({ title: '关于', description: `关于轨道之外和 ${AUTHOR_NAME}。`, path: '/about' })

export default function AboutPage() {
  return (
    <div className="page-shell narrow about-page animate-fade-up">
      <PageHeader title="关于" />
      <section className="about-profile">
        <div className="about-avatar-wrap">
          <Image src={AUTHOR_AVATAR} alt={AUTHOR_NAME} width={84} height={84} fetchPriority="high" />
        </div>
        <div className="about-author-info">
          <h2>{AUTHOR_NAME}</h2>
          <p className="about-handle">@wesyzx</p>
          <div className="social-links">
            <Link href="mailto:hello@guanyan.me" aria-label="发送邮件"><Icon name="mail" /></Link>
            <Link href="https://github.com/wesyzx" target="_blank" aria-label="GitHub"><Icon name="github" /></Link>
            <Link href="https://x.com/wesyzx" target="_blank" aria-label="X"><Icon name="x" /></Link>
            <Link href="/rss.xml" aria-label="RSS"><Icon name="rss" /></Link>
          </div>
        </div>
      </section>
      <div className="content-divider" />
      <div className="prose"><MDXRemote source={getAboutContent()} /></div>
    </div>
  )
}
