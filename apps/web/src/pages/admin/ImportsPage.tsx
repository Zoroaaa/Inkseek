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
  const [uploading, setUploading] = useState<
    Array<{ name: string; status: 'uploading' | 'done' | 'error'; message?: string; progress: number }>
  >([]);
  const [dragging, setDragging] = useState(false);

  const imports = useQuery({
    queryKey: ['admin', 'imports', page, status],
    queryFn: () =>
      api<ImportResponse>(`/api/admin/imports?page=${page}&pageSize=${PAGE_SIZE}${status ? `&status=${status}` : ''}`)
  });

  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api<Record<string, unknown>>('/api/admin/settings'),
    staleTime: 60_000
  });
  const limits = limitsFromSettings(settings.data);

  async function uploadFiles(files: FileList | File[]) {
    const list = Array.from(files).filter(file => /\.(txt|epub)$/i.test(file.name));
    if (!list.length) {
      toast.error('没有找到 .txt 或 .epub 文件');
      return;
    }
    setUploading(list.map(file => ({ name: file.webkitRelativePath || file.name, status: 'uploading' as const, progress: 0 })));
    for (const file of list) {
      const label = file.webkitRelativePath || file.name;
      const limitMb = limitMbFor(file, limits);
      if (file.size > limitMb * 1024 * 1024) {
        setUploading(current =>
          current.map(item =>
            item.name === label ? { ...item, status: 'error', message: `超过 ${limitMb}MB 上限` } : item
          )
        );
        continue;
      }
      try {
        const result = await uploadFile<{ duplicate: boolean; bookId: string }>(
          '/api/admin/import/upload',
          file,
          undefined,
          fraction =>
            setUploading(current =>
              current.map(item => (item.name === label ? { ...item, progress: fraction } : item))
            )
        );
        setUploading(current =>
          current.map(item =>
            item.name === label
              ? { ...item, status: 'done', message: result.duplicate ? '已存在，跳过重复文件' : '已入库，等待解析' }
              : item
          )
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : '上传失败';
        setUploading(current => current.map(item => (item.name === label ? { ...item, status: 'error', message } : item)));
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['admin'] });
    toast.success(`已处理 ${list.length} 个文件`);
  }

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
            {limits.other}MB（设置页可调），相同文件自动跳过。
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

        {uploading.length ? (
          <div className="mt-4 max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {uploading.map(item => (
              <div key={item.name} className="rounded-lg bg-white/50 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="line-clamp-1 text-ink-700">{item.name}</span>
                  <span
                    className={cn(
                      'shrink-0',
                      item.status === 'done' ? 'text-jade' : item.status === 'error' ? 'text-red-600' : 'text-ink-300'
                    )}
                  >
                    {item.message ||
                      (item.status === 'uploading' ? `${Math.round(item.progress * 100)}%` : '上传中…')}
                  </span>
                </div>
                {item.status === 'uploading' ? (
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-ink-900/10">
                    <div
                      className="h-full rounded-full bg-jade transition-all"
                      style={{ width: `${Math.max(2, Math.round(item.progress * 100))}%` }}
                    />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </AdminPanel>

      <AdminPanel
        title="导入记录"
        actions={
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
