import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import { api, deleteRequest, postJson, uploadFile } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { StatusBadge } from '../../components/ui/Badge';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

interface ImportItem {
  id: string;
  bookId: string | null;
  filename: string;
  sourceType: string;
  sourcePath: string | null;
  status: string;
  error: string | null;
  createdAt: number;
}

interface ImportResponse {
  items: ImportItem[];
  total: number;
  page: number;
  pageSize: number;
}

interface ImportBatch {
  batch_id: string;
  total: number;
  completed: number;
  review: number;
  duplicate: number;
  failed: number;
  created_at: number;
}

const PAGE_SIZE = 20;

interface UploadLimits {
  txt: number;
  epub: number;
  other: number;
}

function limitsFromSettings(data?: Record<string, unknown>): UploadLimits {
  const read = (key: string, fallback: number) => {
    const value = Number(data?.[key]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    txt: read('max_upload_txt_mb', 30),
    epub: read('max_upload_epub_mb', 50),
    other: read('max_upload_other_mb', 100)
  };
}

function limitMbFor(file: File, limits: UploadLimits): number {
  if (/\.txt$/i.test(file.name)) return limits.txt;
  if (/\.epub$/i.test(file.name)) return limits.epub;
  return limits.other;
}

function concurrencyFromSettings(data?: Record<string, unknown>): number {
  const value = Math.round(Number(data?.import_upload_concurrency));
  if (!Number.isFinite(value) || value < 1) return 4;
  return Math.min(8, value);
}

interface ActiveUpload {
  key: string;
  name: string;
  progress: number;
}

interface RecentUpload {
  key: string;
  name: string;
  status: 'done' | 'error';
  message?: string;
}

interface UploadStats {
  total: number;
  uploaded: number;
  duplicate: number;
  failed: number;
  finished: number;
}

async function readDirectoryEntries(entry: FileSystemDirectoryEntry, output: File[]): Promise<void> {
  const reader = entry.createReader();
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;
    for (const child of batch) {
      if (child.isFile) {
        const file = await new Promise<File>((resolve, reject) => {
          (child as FileSystemFileEntry).file(resolve, reject);
        });
        output.push(file);
      } else if (child.isDirectory) {
        await readDirectoryEntries(child as FileSystemDirectoryEntry, output);
      }
    }
  }
}

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map(item => (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (!entries.length) return Array.from(dataTransfer.files || []);

  const output: File[] = [];
  for (const entry of entries) {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file(resolve, reject);
      });
      output.push(file);
    } else if (entry.isDirectory) {
      await readDirectoryEntries(entry as FileSystemDirectoryEntry, output);
    }
  }
  return output;
}

export function ImportsPage() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [active, setActive] = useState<ActiveUpload[]>([]);
  const [recent, setRecent] = useState<RecentUpload[]>([]);
  const [stats, setStats] = useState<UploadStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [currentBatchId, setCurrentBatchId] = useState('');
  const failedFilesRef = useRef<Array<{ file: File; label: string }>>([]);
  const [dragging, setDragging] = useState(false);

  const imports = useQuery({
    queryKey: ['admin', 'imports', page, status, batchFilter, keyword],
    queryFn: () =>
      api<ImportResponse>(
        `/api/admin/imports?page=${page}&pageSize=${PAGE_SIZE}${status ? `&status=${status}` : ''}${
          batchFilter ? `&batchId=${batchFilter}` : ''
        }${keyword ? `&q=${encodeURIComponent(keyword)}` : ''}`
      )
  });

  const batches = useQuery({
    queryKey: ['admin', 'import-batches'],
    queryFn: () => api<ImportBatch[]>('/api/admin/import-batches')
  });

  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api<Record<string, unknown>>('/api/admin/settings'),
    staleTime: 60_000
  });
  const limits = limitsFromSettings(settings.data);
  const concurrency = concurrencyFromSettings(settings.data);

  async function uploadFiles(files: FileList | File[], retryBatchId?: string) {
    const list = Array.from(files).filter(file => /\.(txt|epub)$/i.test(file.name));
    if (!list.length) {
      toast.error('没有找到 .txt 或 .epub 文件');
      return;
    }
    const batchId = retryBatchId || crypto.randomUUID();
    const stamp = Date.now();
    const entries = list.map((file, index) => ({
      key: `${stamp}:${index}:${file.webkitRelativePath || file.name}`,
      file,
      label: file.webkitRelativePath || file.name
    }));

    if (!retryBatchId) {
      failedFilesRef.current = [];
      setRecent([]);
      setActive([]);
      setCurrentBatchId(batchId);
      setStats({ total: list.length, uploaded: 0, duplicate: 0, failed: 0, finished: 0 });
    } else {
      setCurrentBatchId(batchId);
      setStats(current =>
        current
          ? {
              ...current,
              failed: Math.max(0, current.failed - list.length),
              finished: Math.max(0, current.finished - list.length)
            }
          : { total: list.length, uploaded: 0, duplicate: 0, failed: 0, finished: 0 }
      );
      failedFilesRef.current = failedFilesRef.current.filter(
        item => !entries.some(entry => entry.label === item.label)
      );
    }

    // 先做体积校验，超限的直接标记失败，不占用上传并发
    const oversized: Array<{ key: string; label: string; message: string }> = [];
    const queue = entries.filter(entry => {
      const limitMb = limitMbFor(entry.file, limits);
      if (entry.file.size <= limitMb * 1024 * 1024) return true;
      oversized.push({ key: entry.key, label: entry.label, message: `超过 ${limitMb}MB 上限` });
      return false;
    });

    if (oversized.length) {
      setRecent(current =>
        [
          ...oversized
            .slice(0, 40)
            .map(item => ({ key: item.key, name: item.label, status: 'error' as const, message: item.message })),
          ...current
        ].slice(0, 40)
      );
      setStats(current =>
        current
          ? { ...current, failed: current.failed + oversized.length, finished: current.finished + oversized.length }
          : current
      );
    }

    let cursor = 0;
    async function worker() {
      while (cursor < queue.length) {
        const entry = queue[cursor];
        cursor += 1;
        if (!entry) return;
        setActive(current => [...current, { key: entry.key, name: entry.label, progress: 0 }]);
        try {
          const result = await uploadFile<{ duplicate: boolean; bookId: string }>(
            '/api/admin/import/upload',
            entry.file,
            { batchId },
            fraction => {
              setActive(current =>
                current.map(item => (item.key === entry.key ? { ...item, progress: fraction } : item))
              );
            }
          );
          setActive(current => current.filter(item => item.key !== entry.key));
          setRecent(current =>
            [
              {
                key: entry.key,
                name: entry.label,
                status: 'done' as const,
                message: result.duplicate ? '已存在，跳过重复文件' : '已入库，等待解析'
              },
              ...current
            ].slice(0, 40)
          );
          setStats(current =>
            current
              ? {
                  ...current,
                  finished: current.finished + 1,
                  uploaded: current.uploaded + (result.duplicate ? 0 : 1),
                  duplicate: current.duplicate + (result.duplicate ? 1 : 0)
                }
              : current
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : '上传失败';
          setActive(current => current.filter(item => item.key !== entry.key));
          setRecent(current =>
            [{ key: entry.key, name: entry.label, status: 'error' as const, message }, ...current].slice(0, 40)
          );
          failedFilesRef.current.push({ file: entry.file, label: entry.label });
          setStats(current =>
            current ? { ...current, finished: current.finished + 1, failed: current.failed + 1 } : current
          );
        }
      }
    }

    setBusy(true);
    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
    } finally {
      setBusy(false);
    }

    await queryClient.invalidateQueries({ queryKey: ['admin'] });
    const remaining = failedFilesRef.current.length;
    toast.success(`已处理 ${list.length} 个文件${remaining ? `，${remaining} 个失败可重试` : ''}`);
  }

  async function retryFailed() {
    const files = failedFilesRef.current.map(item => item.file);
    if (!files.length) return;
    await uploadFiles(files, currentBatchId || crypto.randomUUID());
  }

  const batchPublish = useMutation({
    mutationFn: (id: string) =>
      postJson<{ published: number; failed: Array<{ id: string; error: string }> }>(
        `/api/admin/import-batches/${id}/publish`
      ),
    onSuccess: async result => {
      toast.success(
        `已发布 ${result.published} 本${result.failed.length ? `，${result.failed.length} 本未就绪` : ''}`
      );
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '批次发布失败')
  });

  const batchArchive = useMutation({
    mutationFn: (id: string) =>
      postJson<{ archived: number; skipped: number; failed: Array<{ id: string; error: string }> }>(
        `/api/admin/import-batches/${id}/archive`
      ),
    onSuccess: async result => {
      toast.success(`已归档 ${result.archived} 本`);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '批次归档失败')
  });

  const batchRetry = useMutation({
    mutationFn: (id: string) =>
      postJson<{ queued: number; remaining: number }>(`/api/admin/import-batches/${id}/retry-failed`),
    onSuccess: async result => {
      toast.success(
        `已重新入队 ${result.queued} 本${result.remaining ? `，剩余 ${result.remaining} 本可再点一次` : ''}`
      );
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '重试失败')
  });

  const retry = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/imports/${id}/retry`),
    onSuccess: async () => {
      toast.success('已重新入队');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '重试失败')
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteRequest(`/api/admin/imports/${id}`),
    onSuccess: async () => {
      toast.success('记录已删除');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    }
  });

  return (
    <div>
      <AdminPageHeader title="导入" description="支持单文件、多选、整个文件夹递归导入。系统会自动计算哈希去重、解析章节并进入补全流程。" />

      <AdminPanel className="mb-4">
        <div
          onDragOver={event => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={async event => {
            event.preventDefault();
            setDragging(false);
            const files = await collectDroppedFiles(event.dataTransfer);
            void uploadFiles(files);
          }}
          className={cn(
            'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition',
            dragging ? 'border-vermilion bg-vermilion/5' : 'border-ink-900/15 bg-white/35'
          )}
        >
          <span className="grid h-12 w-12 place-items-center rounded-full bg-ink-900 text-paper">
            <FileUp className="h-5 w-5" />
          </span>
          <p className="display mt-4 text-lg font-bold text-ink-900">把文件或整个文件夹拖进来</p>
          <p className="mt-1 text-xs text-ink-300">
            文件夹会逐级扫描所有 .txt / .epub；单文件上限 TXT {limits.txt}MB / EPUB {limits.epub}MB / 其他{' '}
            {limits.other}MB，同时上传 {concurrency} 个（设置页可调），相同文件自动跳过。
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".txt,.epub"
            className="hidden"
            onChange={event => {
              if (event.target.files) void uploadFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: 'true', directory: 'true' } as React.InputHTMLAttributes<HTMLInputElement>)}
            onChange={event => {
              if (event.target.files) void uploadFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button onClick={() => inputRef.current?.click()}>选择文件</Button>
            <Button variant="ghost" onClick={() => folderInputRef.current?.click()}>
              <FolderOpen className="h-4 w-4" /> 选择文件夹
            </Button>
          </div>
        </div>

        {stats ? (
          <div className="mt-4 rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-500">
              <span>
                总数 <b className="text-ink-900">{stats.total}</b>
              </span>
              <span>
                已处理 <b className="text-ink-900">{stats.finished}</b>
              </span>
              <span className="text-jade">
                成功 <b>{stats.uploaded}</b>
              </span>
              <span className="text-ink-400">
                重复 <b>{stats.duplicate}</b>
              </span>
              <span className={stats.failed ? 'text-red-600' : 'text-ink-300'}>
                失败 <b>{stats.failed}</b>
              </span>
              <span className="text-ink-300">上传中 {active.length}</span>
              {busy ? (
                <span className="ml-auto text-ink-300">上传中请保持页面开启，全部传完再离开</span>
              ) : null}
            </div>
            {!busy && failedFilesRef.current.length ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-red-600">{failedFilesRef.current.length} 个文件上传失败</span>
                <Button variant="ghost" size="sm" onClick={() => void retryFailed()}>
                  重试失败项
                </Button>
              </div>
            ) : null}
            {!busy ? (
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-ink-900/10">
                <div
                  className="h-full rounded-full bg-ink-900 transition-all"
                  style={{
                    width: `${stats.total ? Math.max(2, Math.round((stats.finished / stats.total) * 100)) : 0}%`
                  }}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {active.length || recent.length ? (
          <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {active.map(item => (
              <div key={item.key} className="rounded-lg bg-white/50 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="line-clamp-1 text-ink-700">{item.name}</span>
                  <span className="shrink-0 text-ink-300">{Math.round(item.progress * 100)}%</span>
                </div>
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-ink-900/10">
                  <div
                    className="h-full rounded-full bg-jade transition-all"
                    style={{ width: `${Math.max(2, Math.round(item.progress * 100))}%` }}
                  />
                </div>
              </div>
            ))}
            {recent.map(item => (
              <div key={item.key} className="flex items-center justify-between gap-3 rounded-lg bg-white/40 px-3 py-2 text-xs">
                <span className="line-clamp-1 text-ink-700">{item.name}</span>
                <span className={cn('shrink-0', item.status === 'done' ? 'text-jade' : 'text-red-600')}>
                  {item.message}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </AdminPanel>

      <AdminPanel title="最近导入批次" description="一次多选或文件夹导入会归为同一批次，可整批发布或归档（回滚）">
        {batches.data?.length ? (
          <div className="space-y-2">
            {batches.data.map(batch => (
              <div
                key={batch.batch_id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs',
                  batchFilter === batch.batch_id
                    ? 'border-vermilion/40 bg-vermilion/5'
                    : 'border-ink-900/10 bg-white/40'
                )}
              >
                <div className="min-w-0">
                  <p className="font-medium text-ink-700">{new Date(batch.created_at).toLocaleString()}</p>
                  <p className="mt-0.5 text-[10px] text-ink-300">
                    共 {batch.total} · 完成 {batch.completed} · 待审 {batch.review} · 重复 {batch.duplicate} · 失败{' '}
                    {batch.failed}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setBatchFilter(current => (current === batch.batch_id ? '' : batch.batch_id));
                      setPage(1);
                    }}
                  >
                    {batchFilter === batch.batch_id ? '取消筛选' : '查看'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={batchPublish.isPending}
                    onClick={() => batchPublish.mutate(batch.batch_id)}
                  >
                    发布整批
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={batchArchive.isPending}
                    onClick={() => batchArchive.mutate(batch.batch_id)}
                  >
                    归档整批
                  </Button>
                  {batch.failed ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={batchRetry.isPending}
                      onClick={() => batchRetry.mutate(batch.batch_id)}
                    >
                      重试失败（{batch.failed}）
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="还没有批次记录" description="导入文件后会自动生成批次。" />
        )}
      </AdminPanel>

      <AdminPanel
        title={batchFilter ? `导入记录（批次 ${batchFilter.slice(0, 8)}）` : '导入记录'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={keyword}
              onChange={event => {
                setKeyword(event.target.value);
                setPage(1);
              }}
              placeholder="搜索文件名"
              className="input input-sm w-44"
              aria-label="搜索导入文件名"
            />
            <select className="input input-sm w-32" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
              <option value="">全部状态</option>
              <option value="pending">待处理</option>
              <option value="queued">已入队</option>
              <option value="parsed">已解析</option>
              <option value="review">待审核</option>
              <option value="completed">已完成</option>
              <option value="duplicate">重复</option>
              <option value="failed">失败</option>
            </select>
          </div>
        }
      >
        {imports.isLoading ? <LoadingBlock /> : null}
        {imports.error ? <ErrorState message="导入记录加载失败" retry={() => imports.refetch()} /> : null}
        {imports.data && !imports.data.items.length ? <EmptyState title="还没有导入记录" description="从上方拖入文件或文件夹开始。" /> : null}
        {imports.data && imports.data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th>文件</th>
                    <th>来源</th>
                    <th>状态</th>
                    <th>错误</th>
                    <th>时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {imports.data.items.map(item => (
                    <tr key={item.id}>
                      <td className="max-w-[280px]"><span className="line-clamp-1">{item.filename}</span></td>
                      <td>{item.sourceType}</td>
                      <td><StatusBadge status={item.status === 'queued' || item.status === 'pending' ? 'imported' : item.status === 'review' ? 'pending_review' : item.status === 'completed' ? 'published' : item.status === 'duplicate' ? 'archived' : item.status} /></td>
                      <td className="max-w-[240px] text-[11px] text-red-600"><span className="line-clamp-1">{item.error || '—'}</span></td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">{new Date(item.createdAt).toLocaleString()}</td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <button type="button" className="btn-icon h-7 w-7" title="重新入队" onClick={() => retry.mutate(item.id)}>
                            <RefreshCw className="h-3 w-3" />
                          </button>
                          <button type="button" className="btn-icon h-7 w-7 text-red-500" title="删除记录" onClick={() => remove.mutate(item.id)}>
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          <Pagination className="mt-5" page={page} pageSize={PAGE_SIZE} total={imports.data.total} onChange={setPage} />
          </>
        ) : null}
      </AdminPanel>
    </div>
  );
}
