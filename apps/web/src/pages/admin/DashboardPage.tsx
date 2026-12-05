import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, Database, FileUp, Layers, ListChecks, PenLine } from 'lucide-react';
import type { DashboardPayload } from '@inkseek/shared';
import { formatFileSize, formatNumber } from '@inkseek/shared';
import { api } from '../../lib/api';
import { AdminPageHeader, AdminPanel, StatCard } from '../../components/admin/AdminPage';
import { StatusBadge } from '../../components/ui/Badge';
import { ErrorState, LoadingBlock } from '../../components/ui/State';

const STATUS_ORDER = ['imported', 'parsing', 'parsed', 'enriching', 'pending_review', 'published', 'hidden', 'archived', 'failed'];
const STATUS_LABELS: Record<string, string> = {
  imported: '已导入',
  parsing: '解析中',
  parsed: '待补全',
  enriching: '整理中',
  pending_review: '待审核',
  published: '已发布',
  hidden: '已隐藏',
  archived: '已归档',
  failed: '失败'
};

export function DashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin', 'dashboard'],
    queryFn: () => api<DashboardPayload>('/api/admin/dashboard'),
    refetchInterval: 30_000
  });

  const health = useQuery({
    queryKey: ['admin', 'health'],
    queryFn: () => api<{ queued: number; running: number; stale: number; dead: number }>('/api/admin/health'),
    refetchInterval: 30_000
  });

  if (isLoading) return <LoadingBlock label="正在读取书库状态" />;
  if (error || !data) return <ErrorState message="仪表盘加载失败" retry={() => refetch()} />;

  return (
    <div>
      <AdminPageHeader
        title="仪表盘"
        description="书库的整体状态、导入进度与待处理任务。"
        actions={
          <Link to="/admin/import" className="btn-primary btn-sm">
            <FileUp className="h-3.5 w-3.5" /> 导入新书
          </Link>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="已发布书籍" value={formatNumber(data.totals.books)} hint={`共 ${data.totals.chapters} 章`} icon={<BookOpen className="h-4 w-4" />} />
        <StatCard label="作者" value={formatNumber(data.totals.authors)} icon={<PenLine className="h-4 w-4" />} />
        <StatCard label="总字数" value={formatNumber(data.totals.words)} icon={<Layers className="h-4 w-4" />} />
        <StatCard label="待审核" value={formatNumber(data.counts.pending_review || 0)} hint="低置信度需要人工确认" icon={<ListChecks className="h-4 w-4" />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <AdminPanel title="处理队列" description="导入后各状态的书籍数量">
          <div className="flex flex-wrap gap-2">
            {STATUS_ORDER.map(status => (
              <Link
                key={status}
                to={`/admin/books?status=${status}`}
                className="flex items-center gap-2 rounded-full border border-ink-900/10 bg-white/50 px-3 py-1.5 text-xs text-ink-500 transition hover:border-ink-900/25"
              >
                {STATUS_LABELS[status]}
                <span className="display font-bold text-ink-900">{data.counts[status] || 0}</span>
              </Link>
            ))}
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-ink-900/[0.03] p-4">
              <p className="text-[11px] text-ink-300">原文件占用</p>
              <p className="display mt-1 text-xl font-bold text-ink-900">{formatFileSize(data.storage.originalsBytes)}</p>
            </div>
            <div className="rounded-xl bg-ink-900/[0.03] p-4">
              <p className="text-[11px] text-ink-300">封面资源（估算）</p>
              <p className="display mt-1 text-xl font-bold text-ink-900">{formatFileSize(data.storage.coversBytes)}</p>
            </div>
          </div>
        </AdminPanel>

        <AdminPanel title="最近导入" actions={<Link to="/admin/import" className="text-[11px] text-vermilion hover:underline">全部</Link>}>
          {data.recentImports.length ? (
            <div className="space-y-2">
              {data.recentImports.map(item => (
                <div key={item.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-xs">
                  <span className="line-clamp-1 text-ink-700">{item.filename}</span>
                  <StatusBadge status={item.status === 'queued' || item.status === 'pending' ? 'imported' : item.status === 'review' ? 'pending_review' : item.status === 'completed' ? 'published' : item.status === 'duplicate' ? 'archived' : item.status} />
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-ink-300">还没有导入记录。</p>
          )}
        </AdminPanel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <AdminPanel title="待审核" description="置信度不足，需要你确认元数据" actions={<Link to="/admin/review" className="text-[11px] text-vermilion hover:underline">进入审核</Link>}>
          {data.pendingReview.length ? (
            <div className="space-y-2">
              {data.pendingReview.map(book => (
                <Link key={book.id} to={`/admin/books/${book.id}`} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-xs transition hover:bg-white/60">
                  <span className="line-clamp-1 text-ink-700">{book.title}</span>
                  <span className="shrink-0 text-[10px] text-ink-300">置信度 {(book.confidence * 100).toFixed(0)}%</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-ink-300">没有待审核的书。</p>
          )}
        </AdminPanel>

        <AdminPanel title="失败任务" actions={<Link to="/admin/jobs" className="text-[11px] text-vermilion hover:underline">任务中心</Link>}>
          {health.data ? (
            <div
              className={
                health.data.stale || health.data.dead
                  ? 'mb-3 rounded-lg bg-red-50 px-3 py-2 text-[11px] text-red-600'
                  : 'mb-3 rounded-lg bg-ink-900/[0.03] px-3 py-2 text-[11px] text-ink-300'
              }
            >
              队列 {health.data.queued} · 执行中 {health.data.running} · 僵死 {health.data.stale} · 死信 {health.data.dead}
            </div>
          ) : null}
          {data.failedJobs.length ? (
            <div className="space-y-2">
              {data.failedJobs.map(job => (
                <div key={job.id} className="flex items-start gap-2 rounded-lg px-2 py-2 text-xs">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                  <div className="min-w-0">
                    <p className="font-medium text-ink-700">{job.type}</p>
                    <p className="line-clamp-1 text-[10px] text-ink-300">{job.lastError || '未知错误'}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-ink-300">所有任务正常。</p>
          )}
        </AdminPanel>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Link to="/admin/books" className="btn-ghost btn-sm"><BookOpen className="h-3.5 w-3.5" /> 管理书籍</Link>
        <Link to="/admin/sources" className="btn-ghost btn-sm"><Database className="h-3.5 w-3.5" /> 存储源</Link>
        <Link to="/admin/settings" className="btn-ghost btn-sm">站点设置</Link>
      </div>
    </div>
  );
}
