import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Merge, Sparkles, X } from 'lucide-react';
import { formatFileSize } from '@inkseek/shared';
import { api, postJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Pagination } from '../../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

const PAGE_SIZE = 20;

interface AuditGroup {
  id: string;
  label: string;
  description: string;
  count: number;
}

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
  group: string;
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
  const [group, setGroup] = useState('');
  const [confirmGroup, setConfirmGroup] = useState<AuditGroup | null>(null);

  const runs = useQuery({
    queryKey: ['admin', 'ai-audit', 'runs'],
    queryFn: () => api<AuditRun[]>('/api/admin/ai-audit/runs'),
    refetchInterval: 5000
  });

  const groups = useQuery({
    queryKey: ['admin', 'ai-audit', 'groups'],
    queryFn: () => api<AuditGroup[]>('/api/admin/ai-audit/groups'),
    refetchInterval: 15_000
  });

  const findings = useQuery({
    queryKey: ['admin', 'ai-audit', 'findings', page, status, group],
    queryFn: () =>
      api<FindingResponse>(
        `/api/admin/ai-audit/findings?page=${page}&pageSize=${PAGE_SIZE}${status ? `&status=${status}` : ''}${
          group ? `&group=${encodeURIComponent(group)}` : ''
        }`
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

  const groupMerge = useMutation({
    mutationFn: (group: AuditGroup) => postJson(`/api/admin/ai-audit/groups/${group.id}/merge`),
    onSuccess: async (_data, group) => {
      toast.success(`「${group.label}」已入队一键合并，可在任务中心查看进度`);
      setConfirmGroup(null);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '一键处理失败')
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
        className="mb-4"
        title="按类型一键处理"
        description="同一类型的重复建议可批量合并：保留信息更完整的一本（状态更靠后、章节/字数/体积更大），另一本归档。建议先抽查几条再批量执行。"
      >
        {groups.isLoading ? <LoadingBlock /> : null}
        {groups.error ? <ErrorState message="分组加载失败" retry={() => groups.refetch()} /> : null}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {(groups.data || []).map(group => (
            <div
              key={group.id}
              className={cn(
                'flex flex-col justify-between rounded-xl border p-4 transition',
                group.count
                  ? 'border-ink-900/10 bg-white/45'
                  : 'border-ink-900/[0.06] bg-white/25 opacity-70'
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink-900">{group.label}</h3>
                  <span className="badge badge-accent">{group.count} 条</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-300">{group.description}</p>
              </div>
              <Button
                className="mt-3 w-full"
                size="sm"
                variant="ghost"
                disabled={!group.count || groupMerge.isPending}
                onClick={() => setConfirmGroup(group)}
              >
                <Merge className="h-3.5 w-3.5" /> 一键合并（{group.count}）
              </Button>
            </div>
          ))}
        </div>
        {!groups.isLoading && !(groups.data || []).length ? (
          <p className="py-6 text-center text-xs text-ink-300">还没有可批量处理的重复建议。</p>
        ) : null}
      </AdminPanel>

      <AdminPanel
        title="重复建议"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="input input-sm w-36"
              value={group}
              onChange={event => {
                setGroup(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部类型</option>
              {(groups.data || []).map(item => (
                <option key={item.id} value={item.id}>
                  {item.label}（{item.count}）
                </option>
              ))}
            </select>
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
          </div>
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
                {groups.data?.find(group => group.id === item.group) ? (
                  <span className="badge">
                    {groups.data.find(group => group.id === item.group)?.label}
                  </span>
                ) : null}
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

      <Modal
        open={confirmGroup !== null}
        onOpenChange={open => {
          if (!open) setConfirmGroup(null);
        }}
        title={confirmGroup ? `一键合并：${confirmGroup.label}` : '一键合并'}
        description="批量合并会归档每组中信息较少的一本，操作不可自动撤销，建议先抽查几条。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmGroup(null)}>
              取消
            </Button>
            <Button
              size="sm"
              loading={groupMerge.isPending}
              onClick={() => {
                if (confirmGroup) groupMerge.mutate(confirmGroup);
              }}
            >
              确认合并 {confirmGroup?.count || 0} 条
            </Button>
          </>
        }
      >
        {confirmGroup ? (
          <div className="space-y-3 text-xs leading-relaxed text-ink-500">
            <p>{confirmGroup.description}</p>
            <ul className="space-y-2 rounded-xl border border-ink-900/10 bg-white/45 p-4">
              <li>保留规则：已发布 &gt; 已隐藏 &gt; 待审核 &gt; 待补全 &gt; 已导入；再比较章节数、字数与文件体积；完全相同时保留更早创建的一本。</li>
              <li>被合并的另一本会变为「已归档」，原始文件不会转移到保留书，保留书需要重新解析或补全。</li>
              <li>任务在后台队列分批执行，可在任务中心查看进度；处理完仍有剩余会自动继续。</li>
            </ul>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
