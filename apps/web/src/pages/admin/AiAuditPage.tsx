import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Merge, Sparkles, X } from 'lucide-react';
import { formatFileSize } from '@inkseek/shared';
import { api, postJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';

const PAGE_SIZE = 20;

interface AuditRun {
  id: string;
  status: string;
  total: number;
  processed: number;
  findingsCount: number;
  error: string | null;
  useAi: boolean;
  createdAt: number;
}

interface AuditFinding {
  id: string;
  kind: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string | null;
  bookSize: number;
  relatedId: string | null;
  relatedTitle: string | null;
  relatedAuthor: string | null;
  relatedSize: number | null;
  score: number;
  reason: string | null;
  source: string;
  status: string;
  createdAt: number;
}

interface FindingResponse {
  items: AuditFinding[];
  total: number;
  page: number;
  pageSize: number;
}

const STATUS_LABELS: Record<string, string> = {
  running: '扫描中',
  completed: '已完成',
  failed: '失败'
};

export function AiAuditPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('open');

  const runs = useQuery({
    queryKey: ['admin', 'ai-audit', 'runs'],
    queryFn: () => api<AuditRun[]>('/api/admin/ai-audit/runs'),
    refetchInterval: 5000
  });

  const findings = useQuery({
    queryKey: ['admin', 'ai-audit', 'findings', page, status],
    queryFn: () =>
      api<FindingResponse>(
        `/api/admin/ai-audit/findings?page=${page}&pageSize=${PAGE_SIZE}${status ? `&status=${status}` : ''}`
      )
  });

  const run = useMutation({
    mutationFn: () => postJson<{ runId: string }>('/api/admin/ai-audit/run'),
    onSuccess: async () => {
      toast.success('已开始扫描书库');
      setPage(1);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'ai-audit'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '启动失败')
  });

  const merge = useMutation({
    mutationFn: (input: { id: string; keepId: string }) =>
      postJson<{ merged: boolean }>(`/api/admin/ai-audit/findings/${input.id}/merge`, { keepId: input.keepId }),
    onSuccess: async () => {
      toast.success('已合并，另一本已归档');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '合并失败')
  });

  const ignore = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/ai-audit/findings/${id}/ignore`),
    onSuccess: async () => {
      toast.success('已忽略该建议');
      await queryClient.invalidateQueries({ queryKey: ['admin', 'ai-audit', 'findings'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '操作失败')
  });

  const latest = runs.data?.[0];
  const running = latest?.status === 'running';

  return (
    <div>
      <AdminPageHeader
        title="AI 整理"
        description="扫描书库，找出疑似重复的书：同书名、同作者且体积一致、或书名只差错别字与版本后缀。确认后一键合并。"
        actions={
          <Button loading={run.isPending || running} onClick={() => run.mutate()}>
            <Sparkles className="h-4 w-4" /> 开始扫描
          </Button>
        }
      />

      <AdminPanel className="mb-4" title="扫描状态">
        {runs.isLoading ? <LoadingBlock /> : null}
        {runs.error ? <ErrorState message="运行记录加载失败" retry={() => runs.refetch()} /> : null}
        {latest ? (
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-500">
              <span>
                状态{' '}
                <b className={latest.status === 'failed' ? 'text-red-600' : 'text-ink-900'}>
                  {STATUS_LABELS[latest.status] || latest.status}
                </b>
              </span>
              <span>
                已扫描 <b className="text-ink-900">{latest.processed}</b> / {latest.total} 本
              </span>
              <span>
                发现重复建议 <b className="text-ink-900">{latest.findingsCount}</b> 条
              </span>
              <span>{latest.useAi ? 'AI 确认：开' : 'AI 确认：关'}</span>
              <span className="text-ink-300">{new Date(latest.createdAt).toLocaleString()}</span>
            </div>
            {running && latest.total ? (
              <div className="h-1 w-full overflow-hidden rounded-full bg-ink-900/10">
                <div
                  className="h-full rounded-full bg-jade transition-all"
                  style={{ width: `${Math.max(2, Math.round((latest.processed / latest.total) * 100))}%` }}
                />
              </div>
            ) : null}
            {latest.error ? <p className="text-red-600">错误：{latest.error}</p> : null}
            <p className="text-[11px] text-ink-300">
              扫描在后台分批执行，可以离开此页面；完成后回来查看建议。
            </p>
          </div>
        ) : (
          <p className="py-6 text-center text-xs text-ink-300">还没有扫描记录，点右上角「开始扫描」。</p>
        )}
      </AdminPanel>

      <AdminPanel
        title="重复建议"
        actions={
          <select
            className="input input-sm w-32"
            value={status}
            onChange={event => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="open">待处理</option>
            <option value="merged">已合并</option>
            <option value="ignored">已忽略</option>
            <option value="">全部</option>
          </select>
        }
      >
        {findings.isLoading ? <LoadingBlock /> : null}
        {findings.error ? <ErrorState message="建议加载失败" retry={() => findings.refetch()} /> : null}
        {findings.data && !findings.data.items.length ? (
          <EmptyState
            title={status === 'open' ? '没有待处理的重复建议' : '没有记录'}
            description={status === 'open' ? '扫描完成后，疑似重复的书会出现在这里。' : undefined}
          />
        ) : null}

        <div className="space-y-3">
          {findings.data?.items.map(item => (
            <div key={item.id} className="rounded-xl border border-ink-900/10 bg-white/40 p-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-300">
                <span className="badge badge-accent">相似度 {(item.score * 100).toFixed(0)}%</span>
                <span className="badge">{item.source === 'ai' ? 'AI 判断' : '规则匹配'}</span>
                {item.reason ? <span>{item.reason}</span> : null}
              </div>

              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg bg-ink-900/[0.03] px-3 py-2">
                  <p className="line-clamp-1 text-sm font-medium text-ink-900">{item.bookTitle}</p>
                  <p className="mt-0.5 text-[11px] text-ink-300">
                    {item.bookAuthor || '未知作者'} · {formatFileSize(item.bookSize)}
                  </p>
                </div>
                <div className="rounded-lg bg-ink-900/[0.03] px-3 py-2">
                  <p className="line-clamp-1 text-sm font-medium text-ink-900">{item.relatedTitle || '—'}</p>
                  <p className="mt-0.5 text-[11px] text-ink-300">
                    {item.relatedAuthor || '未知作者'}
                    {item.relatedSize !== null ? ` · ${formatFileSize(item.relatedSize)}` : ''}
                  </p>
                </div>
              </div>

              {item.status === 'open' && item.relatedId ? (
                <div className="mt-2 flex flex-wrap justify-end gap-2">
                  <Button
                    size="sm"
                    loading={merge.isPending}
                    onClick={() => merge.mutate({ id: item.id, keepId: item.bookId })}
                  >
                    <Merge className="h-3.5 w-3.5" /> 保留左侧
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={merge.isPending}
                    onClick={() => merge.mutate({ id: item.id, keepId: item.relatedId! })}
                  >
                    <Merge className="h-3.5 w-3.5" /> 保留右侧
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={ignore.isPending}
                    onClick={() => ignore.mutate(item.id)}
                  >
                    <X className="h-3.5 w-3.5" /> 忽略
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>

        {findings.data && findings.data.total > PAGE_SIZE ? (
          <Pagination
            className="mt-5"
            page={page}
            pageSize={PAGE_SIZE}
            total={findings.data.total}
            onChange={setPage}
          />
        ) : null}
      </AdminPanel>
    </div>
  );
}
