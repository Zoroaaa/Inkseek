import { Link } from 'react-router-dom';

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-ink-900/10 bg-ink-950 text-paper/80">
      <div className="container-page grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-paper text-sm font-bold text-ink-950">墨</span>
            <span className="display text-xl font-bold text-paper">墨寻 Inkseek</span>
          </div>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-paper/55">
            在字里行间，寻一本好书。墨寻是一个自建小说书库的搜索与阅读站点，提供书名、作者、分类与章节检索。
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-paper/35">浏览</p>
          <div className="mt-4 flex flex-col gap-2 text-sm">
            <Link to="/search" className="link-underline w-fit text-paper/70 hover:text-paper">
              全部书籍
            </Link>
            <Link to="/rank" className="link-underline w-fit text-paper/70 hover:text-paper">
              热门榜单
            </Link>
            <Link to="/about" className="link-underline w-fit text-paper/70 hover:text-paper">
              关于墨寻
            </Link>
          </div>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-paper/35">说明</p>
          <p className="mt-4 text-xs leading-relaxed text-paper/45">
            本站为个人书库检索工具，内容仅供学习交流。请支持正版阅读，如有侵权请联系站点管理员处理。
          </p>
        </div>
      </div>
      <div className="border-t border-paper/10">
        <div className="container-page flex flex-col gap-2 py-5 text-[11px] text-paper/35 sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Inkseek · 墨寻藏书</span>
          <span>Built with Cloudflare Workers · D1 · R2</span>
        </div>
      </div>
    </footer>
  );
}
