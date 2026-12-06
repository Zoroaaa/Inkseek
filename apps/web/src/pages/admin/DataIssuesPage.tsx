import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, RefreshCw } from 'lucide-react';
import { api, postJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { StatusBadge } from '../../components/ui/Badge';
import { Pagination } from '../../components/ui/Pagination';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

interface DataIssueRule {
  id: string;
  label: string;
  description: string;
  severity: 'error' | 'warning';
  action: 're-enrich' | 're-parse';
}

interface DataIssueItem {
  bookId: string;
  title: string;
  authorName: string | null;
  coverUrl: string;
  status: string;
  issue: string;
  detail: string;
  updatedAt: number;
  retryable: boolean;
  retries: number;
}

interface DataIssuesResponse {
  items: DataIssueItem[];
  total: number;
  page: number;
  pageSize: number;
  rule: string;
  rules: DataIssueRule[];
}

const PAGE_SIZE = 20;
const FALLBACK = '/fallback-cover.svg';

export function DataIssuesPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const rule = params.get('rule') || 'baike_cover';
  const page = Math.max(1, Number(params.get('page') || 1) || 1);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const issues = useQuery({
    queryKey: ['admin', 'data-issues', rule, page],
    queryFn: () =>
      api<DataIssuesResponse>(
        `/api/admin/data-issues?rule=${encodeURIComponent(rule)}&page=${page}&pageSize=${PAGE_SIZE}`
      )
  });

  useEffect(() => {
    setSelected(new Set());
  }, [rule, page]);

  const rerun = useMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: 're-enrich' | 're-parse' }) =>
      postJson<{ processed: number; failed: Array<{ id: string; error: string }> }>('/api/admin/books/batch', {
        ids,
        action
      }),
    onSuccess: async result => {
      const failed = result.failed?.length || 0;
      toast.success(`已重新入队 ${result.processed} 本${failed ? `，失败 ${failed} 本` : ''}`);
      setSelected(new Set());
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '批量重跑失败')
  });

  const items = issues.data?.items || [];
  const activeRule = issues.data?.rules.find(item => item.id === (issues.data?.rule || rule));
  const allSelected = items.length > 0 && items.every(item => selected.has(item.bookId));

  const rerunAll = useMutation({
    mutationFn: () =>
      postJson<{
        total: number;
        queued: number;
        jobs: number;
        remaining: number;
        skipped: number;
        action: 're-enrich' | 're-parse';
      }>('/api/admin/data-issues/rerun', { rule: activeRule?.id || rule }),
    onSuccess: async result => {
      const suffix = result.remaining ? `，剩余 ${result.remaining} 本可再次点击` : '';
      const skipped = result.skipped ? `，跳过 ${result.skipped} 本已多次重跑仍无进展的书` : '';
      toast.success(`已创建 ${result.jobs} 个重跑任务，共 ${result.queued} 本${skipped}${suffix}`);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '一键重跑失败')
  });

  function changeRule(next: string) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('rule', next);
    nextParams.delete('page');
    setParams(nextParams, { replace: true });
  }

  function changePage(next: number) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('page', String(next));
    setParams(nextParams, { replace: true });
  }

  function toggle(id: string) {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(current => {
      if (items.every(item => current.has(item.bookId))) return new Set();
      return new Set(items.map(item => item.bookId));
    });
  }

  return (
    <div>
      <AdminPageHeader
        title="问题数据"
        description="按规则集中查看可疑的书籍元数据，可勾选批量重跑，也可以一键重跑当前类别。后续规则会继续在这里补充。"
        actions={
          <>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => issues.refetch()}
              disabled={issues.isFetching}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', issues.isFetching && 'animate-spin')} /> 重新扫描
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => rerunAll.mutate()}
              disabled={!issues.data?.total || rerunAll.isPending}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', rerunAll.isPending && 'animate-spin')} />
              一键重跑「{activeRule?.label || '本类'}」（{issues.data?.total ?? 0}）
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => rerun.mutate({ ids: [...selected], action: activeRule?.action || 're-enrich' })}
              disabled={!selected.size || rerun.isPending}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', rerun.isPending && 'animate-spin')} />
              {activeRule?.action === 're-parse' ? '批量重跑解析' : '批量重跑补全'}（{selected.size}）
            </button>
          </>
        }
      />

      <div className="mb-3 flex flex-wrap gap-2">
        {(issues.data?.rules || []).map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => changeRule(item.id)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-xs transition',
              (issues.data?.rule || rule) === item.id
                ? 'border-ink-900 bg-ink-900 text-paper'
                : 'border-ink-900/10 bg-white/50 text-ink-500 hover:border-ink-900/25'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-3xl text-[11px] leading-relaxed text-ink-300">{activeRule?.description}</p>
        <span className="text-[11px] text-ink-300">共 {issues.data?.total ?? 0} 条</span>
      </div>

      <AdminPanel>
        {issues.isLoading ? <LoadingBlock /> : null}
        {issues.error ? (
          <ErrorState
            message={(issues.error as Error)?.message || '问题数据加载失败'}
            retry={() => issues.refetch()}
          />
        ) : null}
        {issues.data && !items.length ? (
          <p className="py-10 text-center text-xs text-ink-300">当前规则没有命中数据。</p>
        ) : null}

        {items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th className="w-8">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleAll}
                        aria-label="全选当前页"
                      />
                    </th>
                    <th>书籍</th>
                    <th>状态</th>
                    <th>问题详情</th>
                    <th>更新时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(item => (
                    <tr key={item.bookId}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(item.bookId)}
                          onChange={() => toggle(item.bookId)}
                          aria-label={`选择 ${item.title}`}
                        />
                      </td>
                      <td>
                        <div className="flex items-center gap-3">
                          <img
                            src={item.coverUrl}
                            alt=""
                            className="h-12 w-8 shrink-0 rounded border border-ink-900/10 object-cover"
                            onError={event => {
                              const target = event.currentTarget;
                              if (!target.src.endsWith(FALLBACK)) target.src = FALLBACK;
                            }}
                          />
                          <div className="min-w-0">
                            <Link
                              to={`/admin/books/${item.bookId}`}
                              className="line-clamp-1 font-medium text-ink-900 hover:text-vermilion"
                            >
                              {item.title}
                            </Link>
                            <p className="mt-0.5 text-[10px] text-ink-300">{item.authorName || '未知作者'}</p>
                          </div>
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={item.status} />
                      </td>
                      <td className="max-w-[320px] text-[11px] text-ink-500">
                        <span className="line-clamp-2">{item.detail}</span>
                        {!item.retryable ? (
                          <span className="ml-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">
                            跳过一键重跑
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">
                        {new Date(item.updatedAt).toLocaleString()}
                      </td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <Link
                            to={`/admin/books/${item.bookId}`}
                            className="btn-icon h-7 w-7"
                            title="编辑"
                          >
                            <Pencil className="h-3 w-3" />
                          </Link>
                          <button
                            type="button"
                            className="btn-icon h-7 w-7"
                            title={activeRule?.action === 're-parse' ? '重跑解析' : '重跑补全'}
                            onClick={() =>
                              rerun.mutate({ ids: [item.bookId], action: activeRule?.action || 're-enrich' })
                            }
                            disabled={rerun.isPending}
                          >
                            <RefreshCw className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              className="mt-5"
              page={page}
              pageSize={PAGE_SIZE}
              total={issues.data?.total ?? 0}
              onChange={changePage}
            />
          </>
        ) : null}
      </AdminPanel>
    </div>
  );
}
