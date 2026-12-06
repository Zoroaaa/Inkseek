import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api, postJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Pagination } from '../../components/ui/Pagination';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

interface Job {
  id: string;
  type: string;
  status: string;
  stale: boolean;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  bookId: string | null;
  bookTitle: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

interface JobsResponse {
  items: Job[];
  total: number;
  page: number;
  pageSize: number;
}

const PAGE_SIZE = 30;

const JOB_TYPE_LABELS: Record<string, string> = {
  parse: '解析',
  enrich: '补全',
  index: '索引',
  s3_scan: '存储扫描',
  organize: '存储整理',
  cleanup: '日常清理',
  ai_audit: 'AI 整理',
  ai_audit_merge: 'AI 整理合并',
  storage_cleanup: '归档清理',
  storage_inventory: '存储扫描',
  storage_orphan_cleanup: '孤儿清理',
  data_issue_rerun: '问题数据重跑'
};

const JOB_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  success: '成功',
  failed: '失败',
  dead: '已放弃'
};

export function JobsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');

  const jobs = useQuery({
    queryKey: ['admin', 'jobs', page, status],
    queryFn: () =>
      api<JobsResponse>(`/api/admin/jobs?page=${page}&pageSize=${PAGE_SIZE}${status ? `&status=${status}` : ''}`),
    refetchInterval: 15_000
  });

  const retry = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/jobs/${id}/retry`),
    onSuccess: async () => {
      toast.success('任务已重新入队');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '重试失败')
  });

  const recover = useMutation({
    mutationFn: () => postJson<{ requeued: number; dead: number }>('/api/admin/jobs/recover-stale'),
    onSuccess: async data => {
      toast.success(`已回收僵死任务：重新入队 ${data.requeued} 条，标记放弃 ${data.dead} 条`);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '回收失败')
  });

  const retryDead = useMutation({
    mutationFn: () => postJson<{ retried: number; failed: number }>('/api/admin/jobs/retry-dead'),
    onSuccess: async data => {
      toast.success(
        `已重新入队 ${data.retried} 条已放弃任务${data.failed ? `，失败 ${data.failed} 条` : ''}`
      );
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '重试已放弃任务失败')
  });

  return (
    <div>
      <AdminPageHeader
        title="任务中心"
        description="解析、补全、索引与存储扫描都在队列中执行。失败任务可重试。"
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => retryDead.mutate()}
              disabled={retryDead.isPending}
              title="把所有「已放弃」任务重置次数并重新入队，每次最多 200 条"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', retryDead.isPending && 'animate-spin')} />
              一键重试已放弃
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => recover.mutate()}
              disabled={recover.isPending}
              title="回收执行超过配置时间的僵死任务：未达上限的重新入队，已达上限的标记为已放弃"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', recover.isPending && 'animate-spin')} />
              回收僵死任务
            </button>
            <select className="input input-sm w-32" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
              <option value="">全部状态</option>
              <option value="stale">僵死</option>
              <option value="queued">排队中</option>
              <option value="running">执行中</option>
              <option value="success">成功</option>
              <option value="failed">失败</option>
              <option value="dead">已放弃</option>
            </select>
          </div>
        }
      />

      <AdminPanel>
        {jobs.isLoading ? <LoadingBlock /> : null}
        {jobs.error ? <ErrorState message="任务列表加载失败" retry={() => jobs.refetch()} /> : null}
        {jobs.data && !jobs.data.items.length ? <p className="py-10 text-center text-xs text-ink-300">没有任务记录。</p> : null}
        {jobs.data && jobs.data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>书籍</th>
                    <th>状态</th>
                    <th>尝试</th>
                    <th>错误</th>
                    <th>创建时间</th>
                    <th>开始时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.data.items.map(job => (
                    <tr key={job.id}>
                      <td className="font-medium text-ink-900">{JOB_TYPE_LABELS[job.type] || job.type}</td>
                      <td className="max-w-56">
                        {job.bookId ? (
                          <Link
                            to={`/admin/books/${job.bookId}`}
                            className="line-clamp-1 text-ink-700 hover:text-vermilion hover:underline"
                            title={job.bookTitle || job.bookId}
                          >
                            {job.bookTitle || '查看书籍'}
                          </Link>
                        ) : (
                          <span className="text-ink-300">—</span>
                        )}
                      </td>
                      <td>
                        <span
                          className={cn(
                            'badge',
                            job.stale && 'border-red-500/20 bg-red-500/10 text-red-700',
                            job.status === 'success' && 'border-jade/20 bg-jade/10 text-jade',
                            job.status === 'failed' && 'border-red-500/20 bg-red-500/10 text-red-700',
                            job.status === 'dead' && 'border-red-500/20 bg-red-500/10 text-red-700',
                            job.status === 'running' && !job.stale && 'border-sky-500/20 bg-sky-500/10 text-sky-700'
                          )}
                        >
                          {job.stale ? '僵死' : JOB_STATUS_LABELS[job.status] || job.status}
                        </span>
                      </td>
                      <td>{job.attempts} / {job.maxAttempts}</td>
                      <td className="max-w-[320px] text-[11px] text-red-600"><span className="line-clamp-1">{job.lastError || '—'}</span></td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">{new Date(job.createdAt).toLocaleString()}</td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">
                        {job.startedAt ? new Date(job.startedAt).toLocaleString() : '—'}
                      </td>
                      <td>
                        <div className="flex justify-end">
                          <button type="button" className="btn-icon h-7 w-7" title="重试" onClick={() => retry.mutate(job.id)}>
                            <RefreshCw className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination className="mt-5" page={page} pageSize={PAGE_SIZE} total={jobs.data.total} onChange={setPage} />
          </>
        ) : null}
      </AdminPanel>
    </div>
  );
}
