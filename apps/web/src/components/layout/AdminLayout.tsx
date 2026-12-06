import { Suspense } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Boxes,
  FolderInput,
  Gauge,
  History,
  LifeBuoy,
  ListChecks,
  LogOut,
  SearchCheck,
  Settings,
  Sparkles,
  Tags,
  Upload,
  Users
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { useAuthStatus } from '../../hooks/useAuth';
import { LoadingBlock } from '../ui/State';

const LINKS = [
  { to: '/admin', label: '仪表盘', icon: Gauge, end: true },
  { to: '/admin/import', label: '导入', icon: Upload },
  { to: '/admin/books', label: '书籍', icon: BookOpen },
  { to: '/admin/review', label: '待审核', icon: ListChecks },
  { to: '/admin/data-issues', label: '问题数据', icon: AlertTriangle },
  { to: '/admin/taxonomy', label: '分类标签', icon: Tags },
  { to: '/admin/sources', label: '存储与 AI', icon: Boxes },
  { to: '/admin/jobs', label: '任务', icon: History },
  { to: '/admin/ai-audit', label: 'AI 整理', icon: Sparkles },
  { to: '/admin/settings', label: '设置', icon: Settings },
  { to: '/admin/users', label: '用户', icon: Users },
  { to: '/admin/help', label: '帮助中心', icon: LifeBuoy },
  { to: '/admin/audit', label: '审计', icon: SearchCheck }
];

export function AdminLayout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const email = auth.data?.user?.email || '';

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => null);
    await queryClient.invalidateQueries({ queryKey: ['auth'] });
    navigate('/admin/login');
  }

  return (
    <div className="flex min-h-screen bg-paper-deep">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-ink-900/10 bg-paper lg:flex">
        <div className="px-5 py-6">
          <NavLink to="/" className="flex items-center gap-2.5">
            <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-ink-900 text-base font-bold text-paper">
              墨
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-paper bg-vermilion" />
            </span>
            <span>
              <span className="display block text-base font-bold text-ink-900">墨寻后台</span>
              <span className="text-[9px] uppercase tracking-[0.24em] text-ink-300">Inkseek Studio</span>
            </span>
          </NavLink>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {LINKS.map(item => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => cn('admin-link', isActive && 'admin-link-active')}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>
        <div className="border-t border-ink-900/10 p-3">
          <p className="mb-2 truncate px-3 text-[11px] text-ink-300">{email}</p>
          <button type="button" onClick={logout} className="admin-link w-full">
            <LogOut className="h-4 w-4" /> 退出登录
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-ink-900/10 bg-paper/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2">
            <NavLink to="/" className="btn-ghost btn-sm lg:hidden">
              <ArrowLeft className="h-3.5 w-3.5" /> 返回站点
            </NavLink>
            <div className="hidden items-center gap-2 text-xs text-ink-300 lg:flex">
              <FolderInput className="h-3.5 w-3.5" />
              小说全生命周期管理
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto lg:hidden">
            {LINKS.map(item => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'whitespace-nowrap rounded-full px-3 py-1.5 text-xs',
                    isActive ? 'bg-ink-900 text-paper' : 'text-ink-500'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <NavLink to="/" className="btn-ghost btn-sm hidden lg:inline-flex">
            查看站点
          </NavLink>
        </header>
        <main className="min-w-0 flex-1 p-4 sm:p-6">
          <Suspense fallback={<LoadingBlock label="正在加载页面" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
