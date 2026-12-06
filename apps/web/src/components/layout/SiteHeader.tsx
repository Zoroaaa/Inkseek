import { Link, NavLink } from 'react-router-dom';
import { BookMarked, Search, ShieldCheck, User } from 'lucide-react';
import { useAuthStatus } from '../../hooks/useAuth';
import { cn } from '../../lib/cn';

const NAV = [
  { to: '/', label: '首页', end: true },
  { to: '/search', label: '搜索' },
  { to: '/rank', label: '榜单' },
  { to: '/shelf', label: '书架' },
  { to: '/about', label: '关于' }
];

export function SiteHeader() {
  const auth = useAuthStatus();
  const user = auth.data?.user;

  return (
    <header className="sticky top-0 z-40 border-b border-ink-900/[0.07] bg-paper/85 backdrop-blur-md">
      <div className="container-page flex h-16 items-center justify-between gap-6">
        <Link to="/" className="group flex items-center gap-2.5">
          <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-ink-900 text-base font-bold text-paper transition group-hover:bg-ink-800">
            墨
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-paper bg-vermilion" />
          </span>
          <span className="flex flex-col leading-none">
            <span className="display text-lg font-bold tracking-wide text-ink-900">墨寻</span>
            <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.22em] text-ink-300">Inkseek</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {NAV.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'rounded-full px-4 py-2 text-sm transition',
                  isActive ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:bg-ink-900/5 hover:text-ink-900'
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            to="/search"
            className="flex h-9 items-center gap-2 rounded-full border border-ink-900/10 bg-white/50 px-3.5 text-xs text-ink-300 transition hover:border-ink-900/25 hover:text-ink-700"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">找一本书</span>
          </Link>
          <Link
            to="/shelf"
            className="btn-icon md:hidden"
            title="我的书架"
            aria-label="我的书架"
          >
            <BookMarked className="h-4 w-4" />
          </Link>
          {user ? (
            <Link
              to="/account"
              className="flex h-9 items-center gap-1.5 rounded-full border border-ink-900/15 bg-white/60 px-3 text-xs font-medium text-ink-700 transition hover:border-ink-900/30 hover:bg-white"
              title="个人中心"
            >
              <User className="h-3.5 w-3.5 text-vermilion" />
              <span className="hidden max-w-[96px] truncate sm:inline">
                {user.displayName || user.email.split('@')[0]}
              </span>
            </Link>
          ) : (
            <Link
              to="/login"
              className="flex h-9 items-center gap-1.5 rounded-full border border-ink-900/15 bg-white/60 px-3 text-xs font-medium text-ink-700 transition hover:border-ink-900/30 hover:bg-white"
            >
              <User className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">登录</span>
            </Link>
          )}
          {(!user || user.role === 'admin') && (
            <Link
              to="/admin"
              className="btn-icon"
              title="后台管理"
              aria-label="后台管理"
            >
              <ShieldCheck className="h-4 w-4" />
            </Link>
          )}
        </div>
      </div>

      <nav className="container-page flex gap-1 overflow-x-auto pb-2 md:hidden">
        {NAV.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition',
                isActive ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:bg-ink-900/5'
              )
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </header>
  );
}
