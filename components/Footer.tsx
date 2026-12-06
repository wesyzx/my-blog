import Link from 'next/link'
import RunningTime from './RunningTime'
import VisitorStats from './VisitorStats'

type BrandIconProps = {
  brand: 'next' | 'edgeone' | 'cloudflare' | 'obsidian'
}

function BrandIcon({ brand }: BrandIconProps) {
  if (brand === 'next') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M8 16V8l8 10V8" />
        <path d="m15.2 8 3.4 4.6" />
      </svg>
    )
  }

  if (brand === 'edgeone') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="5" />
        <path d="M7 8.2h10M7 12h7.2M7 15.8h10" />
      </svg>
    )
  }

  if (brand === 'obsidian') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M19.355 18.538a68.967 68.959 0 0 0 1.858-2.954.81.81 0 0 0-.062-.9c-.516-.685-1.504-2.075-2.042-3.362-.553-1.321-.636-3.375-.64-4.377a1.707 1.707 0 0 0-.358-1.05l-3.198-4.064a3.744 3.744 0 0 1-.076.543c-.106.503-.307 1.004-.536 1.5-.134.29-.29.6-.446.914l-.31.626c-.516 1.068-.997 2.227-1.132 3.59-.124 1.26.046 2.73.815 4.481.128.011.257.025.386.044a6.363 6.363 0 0 1 3.326 1.505c.916.79 1.744 1.922 2.415 3.5zM8.199 22.569c.073.012.146.02.22.02.78.024 2.095.092 3.16.29.87.16 2.593.64 4.01 1.055 1.083.316 2.198-.548 2.355-1.664.114-.814.33-1.735.725-2.58l-.01.005c-.67-1.87-1.522-3.078-2.416-3.849a5.295 5.295 0 0 0-2.778-1.257c-1.54-.216-2.952.19-3.84.45.532 2.218.368 4.829-1.425 7.531zM5.533 9.938c-.023.1-.056.197-.098.29L2.82 16.059a1.602 1.602 0 0 0 .313 1.772l4.116 4.24c2.103-3.101 1.796-6.02.836-8.3-.728-1.73-1.832-3.081-2.55-3.831zM9.32 14.01c.615-.183 1.606-.465 2.745-.534-.683-1.725-.848-3.233-.716-4.577.154-1.552.7-2.847 1.235-3.95.113-.235.223-.454.328-.664.149-.297.288-.577.419-.86.217-.47.379-.885.46-1.27.08-.38.08-.72-.014-1.043-.095-.325-.297-.675-.68-1.06a1.6 1.6 0 0 0-1.475.36l-4.95 4.452a1.602 1.602 0 0 0-.513.952l-.427 2.83c.672.59 2.328 2.316 3.335 4.711.09.21.175.43.253.653z" />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.4 17.5h10.8a3.3 3.3 0 0 0 .4-6.6A5.9 5.9 0 0 0 7.5 9.7a4 4 0 0 0-.1 7.8Z" />
      <path d="M3.5 17.5h2.2" />
    </svg>
  )
}

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="footer-powered" aria-label="网站技术支持">
          <span className="footer-powered-label">BUILT WITH</span>
          <div className="footer-tech-list">
            <Link href="https://nextjs.org/" target="_blank" rel="noopener noreferrer" className="footer-tech footer-tech-next">
              <BrandIcon brand="next" />
              <span>Next.js</span>
            </Link>
            <Link href="https://edgeone.ai/" target="_blank" rel="noopener noreferrer" className="footer-tech footer-tech-edgeone">
              <BrandIcon brand="edgeone" />
              <span>EdgeOne</span>
            </Link>
            <Link href="https://www.cloudflare.com/" target="_blank" rel="noopener noreferrer" className="footer-tech footer-tech-cloudflare">
              <BrandIcon brand="cloudflare" />
              <span>Cloudflare</span>
            </Link>
            <Link href="https://obsidian.md/" target="_blank" rel="noopener noreferrer" className="footer-tech footer-tech-obsidian">
              <BrandIcon brand="obsidian" />
              <span>Obsidian</span>
            </Link>
          </div>
        </div>
        <div className="footer-stats" aria-label="站点运行状态">
          <RunningTime />
          <span aria-hidden="true">·</span>
          <VisitorStats />
        </div>
        <div className="footer-copyright">
          <Link href="/">© 2016–{new Date().getFullYear()} 轨道之外</Link>
          <span aria-hidden="true">·</span>
          <Link href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">浙ICP备16031853号-1</Link>
        </div>
      </div>
    </footer>
  )
}
