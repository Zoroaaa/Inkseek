import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  FolderSearch,
  FolderTree,
  HardDrive,
  Pencil,
  Plus,
  RefreshCw,
  ScanLine,
  Sparkles,
  Trash2,
  Wand2,
  Zap
} from 'lucide-react';
import { formatFileSize, formatNumber } from '@inkseek/shared';
import { api, patchJson, postJson, deleteRequest } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

interface SourceRow {
  id: string;
  name: string;
  type: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  forcePathStyle: boolean;
  enabled: boolean;
  lastScanAt: number | null;
  lastError: string | null;
  createdAt: number;
}

interface StorageOverview {
  organizeEnabled: boolean;
  builtin: Array<{
    binding: string;
    bucketName: string;
    role: string;
    books: number;
    bytes: number;
    detail: string;
  }>;
  categories: Array<{
    id: string;
    name: string;
    slug: string;
    books: number;
    bytes: number;
    organizedBooks: number;
    pendingBooks: number;
  }>;
  uncategorized: { books: number; bytes: number };
  archived: { books: number; bytes: number };
}

interface StorageDistributionItem {
  id: string;
  label: string;
  count: number;
  bytes: number;
}

interface StorageInventoryItem {
  bucket: 'private' | 'public';
  bucketName: string;
  scannedAt: number;
  objectCount: number;
  totalBytes: number;
  distribution: StorageDistributionItem[];
  orphanCount: number;
  orphanBytes: number;
  orphanSamples: string[];
}

type TabId = 'overview' | 'distribution' | 'cleanup' | 'sources' | 'ai';

const TABS: Array<{ id: TabId; label: string; icon: typeof HardDrive }> = [
  { id: 'overview', label: '存储概览', icon: BarChart3 },
  { id: 'distribution', label: '文件分布', icon: FolderTree },
  { id: 'cleanup', label: '清理建议', icon: Trash2 },
  { id: 'sources', label: '外部存储源', icon: FolderSearch },
  { id: 'ai', label: 'AI 与抓取', icon: Sparkles }
];

const EMPTY_FORM = {
  name: '',
  endpoint: '',
  region: 'auto',
  bucket: '',
  prefix: '',
  accessKey: '',
  secretKey: '',
  forcePathStyle: true,
  enabled: true
};

function MetricCard({
  label,
  value,
  hint,
  tone = 'neutral'
}: {
  label: string;
  value: string;
  hint: string;
  tone?: 'neutral' | 'warn';
}) {
  return (
    <div className="rounded-xl border border-ink-900/10 bg-white/45 p-4">
      <p className="text-[11px] font-medium text-ink-300">{label}</p>
      <p className={cn('display mt-2 text-xl font-bold', tone === 'warn' ? 'text-amber-700' : 'text-ink-900')}>{value}</p>
      <p className="mt-1 text-[10px] leading-relaxed text-ink-300">{hint}</p>
    </div>
  );
}

function DistributionTable({ title, items }: { title: string; items: StorageDistributionItem[] }) {
  const total = Math.max(1, items.reduce((sum, item) => sum + item.bytes, 0));
  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold text-ink-900">{title}</h3>
      <div className="space-y-3">
        {items.map(item => (
          <div key={item.id} className="flex items-center gap-3">
            <span className="w-20 shrink-0 text-xs text-ink-700">{item.label}</span>
            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ink-900/10">
              <div
                className="h-full rounded-full bg-jade"
                style={{ width: `${Math.max(1, Math.round((item.bytes / total) * 100))}%` }}
              />
            </div>
            <span className="w-20 shrink-0 text-right text-[11px] text-ink-300">{formatNumber(item.count)} 个</span>
            <span className="w-20 shrink-0 text-right text-[11px] text-ink-500">{formatFileSize(item.bytes)}</span>
          </div>
        ))}
        {!items.length ? <p className="text-xs text-ink-300">暂无对象。</p> : null}
      </div>
    </div>
  );
}

export function SourcesPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab');
  const tab: TabId = TABS.some(item => item.id === rawTab) ? (rawTab as TabId) : 'overview';

  function changeTab(next: TabId) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('tab', next);
    setParams(nextParams, { replace: true });
  }

  const [modal, setModal] = useState<{ open: boolean; editing?: SourceRow }>({ open: false });
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [orphanOpen, setOrphanOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });

  const sources = useQuery({
    queryKey: ['admin', 'sources'],
    queryFn: () => api<SourceRow[]>('/api/admin/sources')
  });

  const storage = useQuery({
    queryKey: ['admin', 'storage'],
    queryFn: () => api<StorageOverview>('/api/admin/storage/overview')
  });

  const inventory = useQuery({
    queryKey: ['admin', 'storage', 'inventory'],
    queryFn: () => api<StorageInventoryItem[]>('/api/admin/storage/inventory'),
    refetchInterval: 15_000
  });

  const privateInventory = inventory.data?.find(item => item.bucket === 'private');
  const publicInventory = inventory.data?.find(item => item.bucket === 'public');
  const privateGroup = (id: string) => privateInventory?.distribution.find(item => item.id === id);
  const publicGroup = (id: string) => publicInventory?.distribution.find(item => item.id === id);
  const orphanCount = (privateInventory?.orphanCount || 0) + (publicInventory?.orphanCount || 0);
  const orphanBytes = (privateInventory?.orphanBytes || 0) + (publicInventory?.orphanBytes || 0);

  const organize = useMutation({
    mutationFn: () => postJson('/api/admin/storage/organize'),
    onSuccess: async () => {
      toast.success('存储整理任务已入队');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '整理任务创建失败')
  });

  const scanInventory = useMutation({
    mutationFn: () => postJson('/api/admin/storage/scan'),
    onSuccess: async () => {
      toast.success('存储扫描任务已入队，完成后刷新查看');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '扫描任务创建失败')
  });

  const cleanupArchived = useMutation({
    mutationFn: () => postJson('/api/admin/storage/cleanup-archived'),
    onSuccess: async () => {
      toast.success('归档文件清理任务已入队，可在任务中心查看进度');
      setCleanupOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '清理任务创建失败')
  });

  const cleanupOrphans = useMutation({
    mutationFn: () => postJson('/api/admin/storage/cleanup-orphans'),
    onSuccess: async () => {
      toast.success('孤儿对象清理任务已入队，完成后重新扫描查看结果');
      setOrphanOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '清理任务创建失败')
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin'] });

  const save = useMutation({
    mutationFn: () => {
      const base = {
        name: form.name,
        endpoint: form.endpoint,
        region: form.region || 'auto',
        bucket: form.bucket,
        prefix: form.prefix,
        forcePathStyle: form.forcePathStyle,
        enabled: form.enabled
      };
      if (modal.editing) {
        return patchJson(`/api/admin/sources/${modal.editing.id}`, {
          ...base,
          ...(form.accessKey && form.secretKey ? { accessKey: form.accessKey, secretKey: form.secretKey } : {})
        });
      }
      return postJson('/api/admin/sources', {
        ...base,
        type: 's3',
        accessKey: form.accessKey,
        secretKey: form.secretKey
      });
    },
    onSuccess: async () => {
      toast.success('存储源已保存');
      setModal({ open: false });
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '保存失败')
  });

  const test = useMutation({
    mutationFn: (id: string) => postJson<{ ok: boolean; error?: string }>(`/api/admin/sources/${id}/test`),
    onSuccess: result => {
      if (result.ok) toast.success('连接成功');
      else toast.error(result.error || '连接失败');
    },
    onError: error => toast.error(error instanceof Error ? error.message : '测试失败')
  });

  const scanSource = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/sources/${id}/scan`),
    onSuccess: async () => {
      toast.success('扫描任务已入队');
      await refresh();
    }
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteRequest(`/api/admin/sources/${id}`),
    onSuccess: async () => {
      toast.success('存储源已删除');
      await refresh();
    }
  });

  function openCreate() {
    setForm({ ...EMPTY_FORM });
    setModal({ open: true });
  }

  function openEdit(source: SourceRow) {
    setForm({
      name: source.name,
      endpoint: source.endpoint,
      region: source.region,
      bucket: source.bucket,
      prefix: source.prefix,
      accessKey: '',
      secretKey: '',
      forcePathStyle: source.forcePathStyle,
      enabled: source.enabled
    });
    setModal({ open: true, editing: source });
  }

  const privateBytes = privateInventory?.totalBytes || 0;
  const publicBytes = publicInventory?.totalBytes || 0;
  const activeOriginalBytes = storage.data?.builtin.find(item => item.binding === 'MEDIA_PRIVATE')?.bytes || 0;
  const activeBooks = storage.data?.builtin.find(item => item.binding === 'MEDIA_PRIVATE')?.books || 0;
  const archivedBytes = storage.data?.archived.bytes || 0;
  const archivedBooks = storage.data?.archived.books || 0;
  const derivedBytes = privateGroup('derived')?.bytes || 0;
  const derivedCount = privateGroup('derived')?.count || 0;
  const coverBytes = publicGroup('covers')?.bytes || 0;
  const coverCount = publicGroup('covers')?.count || 0;

  return (
    <div>
      <AdminPageHeader
        title="存储与 AI"
        description="按功能查看 R2 实际占用、文件分布、清理建议与外部存储源。"
        actions={
          <>
            <Button size="sm" variant="ghost" loading={scanInventory.isPending} onClick={() => scanInventory.mutate()}>
              <ScanLine className="h-3.5 w-3.5" /> 扫描存储
            </Button>
            {tab === 'sources' ? (
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" /> 添加外部存储源
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-5 flex flex-wrap gap-1.5 rounded-2xl border border-ink-900/10 bg-white/45 p-1.5">
        {TABS.map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => changeTab(item.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition',
                tab === item.id
                  ? 'bg-ink-900 text-paper shadow-[0_8px_20px_-14px_rgba(11,20,38,0.9)]'
                  : 'text-ink-500 hover:bg-white/70 hover:text-ink-900'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'overview' ? (
        <div className="space-y-4">
          <AdminPanel
            title="R2 实际占用"
            description="来自最近一次存储扫描；点击右上角「扫描存储」可刷新。"
            actions={
              <span className="text-[11px] text-ink-300">
                {privateInventory?.scannedAt
                  ? `上次扫描：${new Date(privateInventory.scannedAt).toLocaleString()}`
                  : '还没有扫描记录'}
              </span>
            }
          >
            {inventory.isLoading ? <LoadingBlock /> : null}
            {inventory.error ? <ErrorState message="存储清单加载失败" retry={() => inventory.refetch()} /> : null}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <MetricCard
                label="私有桶实际占用"
                value={privateInventory ? formatFileSize(privateBytes) : '未扫描'}
                hint={
                  privateInventory
                    ? `${formatNumber(privateInventory.objectCount)} 个对象 · 原文 + 章节分块 + 历史残留`
                    : '点击右上角「扫描存储」获取真实占用'
                }
              />
              <MetricCard
                label="公开桶实际占用"
                value={publicInventory ? formatFileSize(publicBytes) : '未扫描'}
                hint={
                  publicInventory
                    ? `${formatNumber(publicInventory.objectCount)} 个对象 · 主要是封面`
                    : '点击右上角「扫描存储」获取真实占用'
                }
              />
              <MetricCard
                label="D1 登记的在用原文"
                value={formatFileSize(activeOriginalBytes)}
                hint={`${formatNumber(activeBooks)} 本书 · 不含章节分块、封面与归档书籍`}
              />
              <MetricCard
                label="章节分块（derived/）"
                value={formatFileSize(derivedBytes)}
                hint={`${formatNumber(derivedCount)} 个对象 · 正文在 R2 的第二份存储`}
              />
              <MetricCard
                label="封面（covers/）"
                value={formatFileSize(coverBytes)}
                hint={`${formatNumber(coverCount)} 个对象 · 含候选封面与历史封面`}
              />
              <MetricCard
                label="归档 / 合并书籍"
                value={`${formatNumber(archivedBooks)} 本`}
                hint={`原文约 ${formatFileSize(archivedBytes)} · 可在「清理建议」中释放`}
                tone={archivedBooks ? 'warn' : 'neutral'}
              />
              <MetricCard
                label="孤儿对象"
                value={formatFileSize(orphanBytes)}
                hint={`${formatNumber(orphanCount)} 个对象 · 书籍记录已不存在，可在「清理建议」中删除`}
                tone={orphanCount ? 'warn' : 'neutral'}
              />
            </div>
          </AdminPanel>

          <AdminPanel title="统计口径">
            <p className="text-[11px] leading-relaxed text-ink-500">
              后台的「D1 登记原文」只统计 D1 中在用书籍的 `file_size`。R2 私有桶还包括章节分块（derived/）、待整理/历史原文、归档/合并书籍与历史残留；
              公开桶的封面完全不在 D1 原文统计里。因此 R2 控制台的实际占用通常会明显大于原文统计。
              点击「扫描存储」会遍历两个 R2 桶并计算真实对象数与体积。
            </p>
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'distribution' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title="私有桶文件分布" description="按 R2 key 的顶层前缀统计。">
            {privateInventory ? (
              <DistributionTable title={privateInventory.bucketName} items={privateInventory.distribution} />
            ) : (
              <p className="py-8 text-center text-xs text-ink-300">
                还没有私有桶扫描数据，点击右上角「扫描存储」。
              </p>
            )}
          </AdminPanel>

          <AdminPanel title="公开桶文件分布" description="封面按实际对象统计，包含同一本书的候选封面。">
            {publicInventory ? (
              <DistributionTable title={publicInventory.bucketName} items={publicInventory.distribution} />
            ) : (
              <p className="py-8 text-center text-xs text-ink-300">
                还没有公开桶扫描数据，点击右上角「扫描存储」。
              </p>
            )}
          </AdminPanel>

          <AdminPanel className="xl:col-span-2" title="按分类的书籍原文">
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th>分类</th>
                    <th>书籍</th>
                    <th>原文体积</th>
                    <th>整理状态</th>
                  </tr>
                </thead>
                <tbody>
                  {storage.data?.categories.map(category => (
                    <tr key={category.id}>
                      <td>
                        <span className="flex items-center gap-1.5 font-medium text-ink-900">
                          <FolderTree className="h-3.5 w-3.5 text-ink-300" />
                          {category.name}
                        </span>
                      </td>
                      <td>{formatNumber(category.books)} 本</td>
                      <td>{formatFileSize(category.bytes)}</td>
                      <td>
                        {category.pendingBooks ? (
                          <span className="text-amber-700">待整理 {category.pendingBooks}</span>
                        ) : (
                          <span className="text-jade">已整理</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {storage.data?.uncategorized.books ? (
                    <tr>
                      <td>未分类</td>
                      <td>{formatNumber(storage.data.uncategorized.books)} 本</td>
                      <td>{formatFileSize(storage.data.uncategorized.bytes)}</td>
                      <td className="text-amber-700">待分类</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {!storage.data?.categories.length ? <p className="py-8 text-center text-xs text-ink-300">还没有已分类的书籍。</p> : null}
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'cleanup' ? (
        <div className="space-y-4">
          <AdminPanel title="清理建议" description="先扫描存储，再按建议逐项清理。清理任务都在后台队列执行。">
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="rounded-xl border border-ink-900/10 bg-white/45 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-ink-900">归档 / 合并书籍</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-300">
                      合并只归档源书，不会自动删除原文、章节分块与封面。清理会一并删除这些 R2 对象和 D1 中的书籍及关联记录。
                    </p>
                  </div>
                  <span className="badge badge-accent">{archivedBooks} 本</span>
                </div>
                <p className="mt-2 text-xs text-ink-500">原文约 {formatFileSize(archivedBytes)}，分块与封面另计。</p>
                <Button
                  className="mt-3"
                  size="sm"
                  variant="ghost"
                  disabled={!archivedBooks}
                  onClick={() => setCleanupOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> 彻底清理归档书籍
                </Button>
              </div>

              <div className="rounded-xl border border-ink-900/10 bg-white/45 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-ink-900">孤儿对象</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-300">
                      书籍记录已不存在，但 R2 里还留着 `covers/`、`derived/`、`inbox/`、`library/` 等对象。只按 bookId 匹配删除，不碰无法解析的手工对象。
                    </p>
                  </div>
                  <span className={orphanCount ? 'badge border-amber-500/20 bg-amber-500/10 text-amber-700' : 'badge'}>
                    {orphanCount} 个
                  </span>
                </div>
                <p className="mt-2 text-xs text-ink-500">约 {formatFileSize(orphanBytes)}。</p>
                {orphanCount ? (
                  <p className="mt-1 line-clamp-1 text-[10px] text-ink-300">示例：{privateInventory?.orphanSamples[0] || publicInventory?.orphanSamples[0]}</p>
                ) : null}
                <Button className="mt-3" size="sm" variant="ghost" disabled={!orphanCount} onClick={() => setOrphanOpen(true)}>
                  <AlertTriangle className="h-3.5 w-3.5" /> 清理孤儿对象
                </Button>
              </div>

              <div className="rounded-xl border border-ink-900/10 bg-white/45 p-4 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-ink-900">存储目录整理</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-300">
                      把 `inbox/`、`originals/` 下的原文移动到 `library/分类/bookId/`，并按「书名 - 作者」重命名。不会删除任何书籍。
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={organize.isPending}
                    disabled={!storage.data?.organizeEnabled}
                    onClick={() => organize.mutate()}
                  >
                    <Wand2 className="h-3.5 w-3.5" /> 整理已有书籍
                  </Button>
                </div>
                {!storage.data?.organizeEnabled ? (
                  <p className="mt-2 text-[11px] text-amber-700">自动整理已关闭，可在设置中开启。</p>
                ) : null}
              </div>
            </div>
          </AdminPanel>

          <AdminPanel title="清理前提醒">
            <p className="text-[11px] leading-relaxed text-ink-500">
              清理操作不可撤销。建议先执行一次「扫描存储」确认清单；合并重复书后先跑「彻底清理归档书籍」，再跑「清理孤儿对象」。
              当前在用书籍的章节分块不会被清理，这是正常的二次存储。
            </p>
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'sources' ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="display text-lg font-bold text-ink-900">外部 S3 兼容存储</h2>
            <span className="text-[11px] text-ink-300">R2 / 阿里云 OSS / 腾讯 COS / MinIO</span>
          </div>

          {sources.isLoading ? <LoadingBlock /> : null}
          {sources.error ? <ErrorState message="存储源加载失败" retry={() => sources.refetch()} /> : null}

          <div className="grid gap-4 lg:grid-cols-2">
            {sources.data?.map(source => (
              <AdminPanel key={source.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="display text-lg font-bold text-ink-900">{source.name}</h3>
                      <span className={source.enabled ? 'badge badge-jade' : 'badge'}>{source.enabled ? '启用' : '停用'}</span>
                    </div>
                    <p className="mt-1 break-all text-[11px] text-ink-300">
                      {source.endpoint} / {source.bucket}
                      {source.prefix ? ` / ${source.prefix}` : ''}
                    </p>
                    <p className="mt-1 text-[10px] text-ink-300">
                      最近扫描：{source.lastScanAt ? new Date(source.lastScanAt).toLocaleString() : '从未'}
                    </p>
                    {source.lastError ? <p className="mt-1 line-clamp-2 text-[10px] text-red-600">{source.lastError}</p> : null}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" className="btn-icon h-8 w-8" title="测试连接" onClick={() => test.mutate(source.id)}>
                      <Zap className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className="btn-icon h-8 w-8" title="开始扫描" onClick={() => scanSource.mutate(source.id)}>
                      <FolderSearch className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className="btn-icon h-8 w-8" title="编辑" onClick={() => openEdit(source)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon h-8 w-8 text-red-500"
                      title="删除"
                      onClick={() => {
                        if (window.confirm(`删除存储源「${source.name}」？已导入的书籍不受影响。`)) remove.mutate(source.id);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="ghost" size="sm" onClick={() => test.mutate(source.id)}>
                    <Zap className="h-3.5 w-3.5" /> 测试连接
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => scanSource.mutate(source.id)}>
                    <RefreshCw className="h-3.5 w-3.5" /> 扫描导入
                  </Button>
                </div>
              </AdminPanel>
            ))}
          </div>

          {sources.data && !sources.data.length ? (
            <AdminPanel className="mt-4">
              <p className="py-10 text-center text-sm text-ink-300">还没有配置存储源。点击右上角添加一个 S3 兼容存储。</p>
            </AdminPanel>
          ) : null}
        </div>
      ) : null}

      {tab === 'ai' ? (
        <AdminPanel title="AI 与元数据来源" description="AI Key、模型与抓取源开关在「设置」页统一管理。">
          <div className="space-y-3 text-xs leading-relaxed text-ink-500">
            <p>元数据抓取顺序固定为：百度百科 → 起点中文网（百科成功则不再回退起点）。</p>
            <p>百科会校验书名、小说类型、作者一致性或缺作者时的主角名旁证；无法确认时宁可不采纳。</p>
            <p>可信源之后才会执行 AI 补全：只在简介缺失、标签不足或分类缺失时补齐；AI 标签只能从后台标签清单选择。</p>
            <p>所有来源都没有封面时，生成 SVG 兜底封面。</p>
            <p>
              需要修改模型、提示词、抓取源或 Browser Rendering 时，前往{' '}
              <Link to="/admin/settings" className="text-vermilion hover:underline">
                设置 → AI 与抓取
              </Link>
              。
            </p>
          </div>
        </AdminPanel>
      ) : null}

      <Modal
        open={cleanupOpen}
        onOpenChange={setCleanupOpen}
        title="彻底清理归档/合并书籍"
        description="此操作不可撤销，会同时删除 R2 文件与 D1 中的书籍及关联记录。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setCleanupOpen(false)}>取消</Button>
            <Button variant="danger" size="sm" loading={cleanupArchived.isPending} onClick={() => cleanupArchived.mutate()}>
              确认清理
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs leading-relaxed text-ink-500">
          <p>
            将彻底删除 <b className="text-ink-900">{archivedBooks}</b> 本归档/合并书籍的原始文件、章节分块、封面，
            以及 D1 中的书籍记录和标签、别名、封面候选、补全记录、导入记录等关联数据，原文约{' '}
            <b className="text-ink-900">{formatFileSize(archivedBytes)}</b>。
          </p>
          <p>清理后这些书不会再出现在管理后台，如果以后需要，只能重新导入。</p>
          <p>任务在后台分批执行，可在任务中心查看进度；处理完仍有剩余会自动继续。</p>
        </div>
      </Modal>

      <Modal
        open={orphanOpen}
        onOpenChange={setOrphanOpen}
        title="清理孤儿 R2 对象"
        description="只删除 bookId 已不存在于 D1 的对象，无法解析 bookId 的手工对象不会被删除。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setOrphanOpen(false)}>取消</Button>
            <Button variant="danger" size="sm" loading={cleanupOrphans.isPending} onClick={() => cleanupOrphans.mutate()}>
              确认清理
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs leading-relaxed text-ink-500">
          <p>
            最近一次扫描发现 <b className="text-ink-900">{orphanCount}</b> 个孤儿对象，约{' '}
            <b className="text-ink-900">{formatFileSize(orphanBytes)}</b>。
          </p>
          <p>清理会实际删除这些 R2 对象，不可撤销。建议先确认清单中的示例 key 符合预期。</p>
          <p>清理完成后可重新扫描，确认孤儿数量归零。</p>
        </div>
      </Modal>

      <Modal
        open={modal.open}
        onOpenChange={open => setModal({ open })}
        title={modal.editing ? '编辑存储源' : '添加存储源'}
        description="密钥会使用 CREDENTIALS_KEY 加密后存入 D1"
        wide
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setModal({ open: false })}>取消</Button>
            <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>保存</Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="名称"><Input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="我的 OSS 书库" /></Field>
          <Field label="Endpoint"><Input value={form.endpoint} onChange={event => setForm({ ...form, endpoint: event.target.value })} placeholder="https://oss-cn-hangzhou.aliyuncs.com" /></Field>
          <Field label="Region"><Input value={form.region} onChange={event => setForm({ ...form, region: event.target.value })} placeholder="auto" /></Field>
          <Field label="Bucket"><Input value={form.bucket} onChange={event => setForm({ ...form, bucket: event.target.value })} placeholder="novels" /></Field>
          <Field label="前缀（可选）"><Input value={form.prefix} onChange={event => setForm({ ...form, prefix: event.target.value })} placeholder="books/" /></Field>
          <Field label="AccessKey"><Input value={form.accessKey} onChange={event => setForm({ ...form, accessKey: event.target.value })} placeholder={modal.editing ? '留空保持不变' : 'AK'} /></Field>
          <Field label="SecretKey"><Input type="password" value={form.secretKey} onChange={event => setForm({ ...form, secretKey: event.target.value })} placeholder={modal.editing ? '留空保持不变' : 'SK'} /></Field>
          <div className="flex items-end gap-4 pb-2">
            <label className="flex items-center gap-2 text-xs text-ink-500">
              <input type="checkbox" checked={form.forcePathStyle} onChange={event => setForm({ ...form, forcePathStyle: event.target.checked })} />
              Path-style
            </label>
            <label className="flex items-center gap-2 text-xs text-ink-500">
              <input type="checkbox" checked={form.enabled} onChange={event => setForm({ ...form, enabled: event.target.checked })} />
              启用
            </label>
          </div>
        </div>
      </Modal>
    </div>
  );
}
