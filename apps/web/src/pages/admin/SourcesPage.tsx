import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderSearch, FolderTree, HardDrive, Pencil, Plus, RefreshCw, Trash2, Wand2, Zap } from 'lucide-react';
import { formatFileSize, formatNumber } from '@inkseek/shared';
import { api, patchJson, postJson, deleteRequest } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';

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

export function SourcesPage() {
  const queryClient = useQueryClient();
  const [modal, setModal] = useState<{ open: boolean; editing?: SourceRow }>({ open: false });
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });

  const sources = useQuery({
    queryKey: ['admin', 'sources'],
    queryFn: () => api<SourceRow[]>('/api/admin/sources')
  });

  const storage = useQuery({
    queryKey: ['admin', 'storage'],
    queryFn: () => api<StorageOverview>('/api/admin/storage/overview')
  });

  const organize = useMutation({
    mutationFn: () => postJson('/api/admin/storage/organize'),
    onSuccess: async () => {
      toast.success('存储整理任务已入队');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '整理任务创建失败')
  });

  const cleanup = useMutation({
    mutationFn: () => postJson('/api/admin/storage/cleanup-archived'),
    onSuccess: async () => {
      toast.success('归档文件清理任务已入队，可在任务中心查看进度');
      setCleanupOpen(false);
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

  const scan = useMutation({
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

  return (
    <div>
      <AdminPageHeader
        title="存储与来源"
        description="内置 R2 桶、按分类的存储目录，以及 S3 兼容外部书库。"
        actions={<Button size="sm" onClick={openCreate}><Plus className="h-3.5 w-3.5" /> 添加外部存储源</Button>}
      />

      <AdminPanel
        title="内置 R2 存储"
        description="由 Worker 直接绑定，无需填写密钥"
        className="mb-4"
      >
        <div className="grid gap-3 md:grid-cols-2">
          {storage.data?.builtin.map(bucket => (
            <div key={bucket.binding} className="rounded-xl border border-ink-900/10 bg-white/45 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-ink-900 text-paper">
                    <HardDrive className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="font-mono text-sm font-semibold text-ink-900">{bucket.bucketName}</p>
                    <p className="text-[10px] text-ink-300">{bucket.binding} · {bucket.role}</p>
                  </div>
                </div>
                <span className="badge badge-jade">已绑定</span>
              </div>
              <div className="mt-4 flex items-end justify-between gap-3">
                <div>
                  <p className="display text-xl font-bold text-ink-900">
                    {bucket.binding === 'MEDIA_PRIVATE'
                      ? `${formatNumber(bucket.books)} 本`
                      : `${formatNumber(bucket.books)} 张封面`}
                  </p>
                  <p className="mt-1 text-[10px] text-ink-300">{bucket.detail}</p>
                </div>
                <p className="text-xs font-medium text-ink-500">
                  {bucket.binding === 'MEDIA_PRIVATE' ? formatFileSize(bucket.bytes) : '封面按 bookId 关联'}
                </p>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-[11px] leading-relaxed text-ink-300">
          这里统计的是 D1 中登记的书籍原文大小，不含章节分块（derived/）、封面、归档/合并书籍
          {storage.data?.archived.books ? `（另计 ${storage.data.archived.books} 本 · ${formatFileSize(storage.data.archived.bytes)}）` : ''}
          与历史残留。Cloudflare R2 控制台统计的是整个桶的实际占用，包含以上全部内容，所以通常会比这里大。
        </p>
        {storage.isLoading ? <p className="mt-3 text-[11px] text-ink-300">正在统计存储…</p> : null}
      </AdminPanel>

      <AdminPanel
        title="按分类的存储目录"
        description="上传先进入 inbox/，AI 分类完成后自动移动到 library/{分类}/{bookId}/"
        className="mb-4"
        actions={
          <Button
            size="sm"
            variant="ghost"
            loading={organize.isPending}
            disabled={!storage.data?.organizeEnabled}
            onClick={() => organize.mutate()}
          >
            <Wand2 className="h-3.5 w-3.5" /> 整理已有书籍
          </Button>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2 text-[11px]">
          <span className={storage.data?.organizeEnabled ? 'badge badge-jade' : 'badge'}>
            {storage.data?.organizeEnabled ? '自动整理已开启' : '自动整理已关闭'}
          </span>
          {!storage.data?.organizeEnabled ? <span className="text-ink-300">可在「设置」中开启</span> : null}
          {storage.data?.uncategorized.books ? (
            <span className="badge border-amber-500/20 bg-amber-500/10 text-amber-700">
              未分类 {storage.data.uncategorized.books} 本
            </span>
          ) : null}
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {storage.data?.categories.map(category => (
            <div key={category.id} className="rounded-xl border border-ink-900/[0.08] bg-white/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-ink-900">
                  <FolderTree className="h-3.5 w-3.5 text-ink-300" />
                  {category.name}
                </span>
                <span className="text-[10px] text-ink-300">{formatNumber(category.books)} 本</span>
              </div>
              <p className="mt-1 truncate font-mono text-[10px] text-ink-300">library/{category.slug}/</p>
              <div className="mt-2 flex items-center justify-between text-[10px] text-ink-300">
                <span>{formatFileSize(category.bytes)}</span>
                {category.pendingBooks ? (
                  <span className="text-amber-700">待整理 {category.pendingBooks}</span>
                ) : (
                  <span className="text-jade">已整理</span>
                )}
              </div>
            </div>
          ))}
        </div>
        {storage.data && !storage.data.categories.length ? (
          <p className="rounded-xl border border-dashed border-ink-900/15 px-4 py-8 text-center text-xs text-ink-300">
            还没有已分类的书籍。上传后 AI 会自动分类并移动到对应目录。
          </p>
        ) : null}
      </AdminPanel>

      <AdminPanel
        className="mt-4"
        title="存储清理"
        description="合并只会归档源书，不会自动删除它的原始文件、章节分块与封面，这是 R2 实际占用高于后台原文统计的主要原因之一。"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs leading-relaxed text-ink-500">
            当前有归档/合并书籍{' '}
            <b className="text-ink-900">{storage.data?.archived.books || 0}</b> 本 · 原文约{' '}
            <b className="text-ink-900">{formatFileSize(storage.data?.archived.bytes || 0)}</b>
            {storage.data?.archived.books ? '，可清理它们在 R2 中的原文、分块与封面，D1 记录会保留。' : '，暂无可清理内容。'}
          </div>
          <Button
            size="sm"
            variant="ghost"
            disabled={!storage.data?.archived.books}
            onClick={() => setCleanupOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" /> 清理归档文件
          </Button>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-ink-300">
          清理后归档书将无法直接恢复原文或封面；当前在用书籍的章节分块（derived/）不会被清理，所以 R2 实际占用仍会大于这里的原文统计。
        </p>
      </AdminPanel>

      <div className="mb-2 mt-6 flex items-center justify-between">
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
                <button type="button" className="btn-icon h-8 w-8" title="开始扫描" onClick={() => scan.mutate(source.id)}>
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
              <Button variant="ghost" size="sm" onClick={() => scan.mutate(source.id)}>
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

      <AdminPanel className="mt-4" title="AI 与元数据来源" description="AI Key、模型与抓取源开关在「设置」页统一管理。">
        <p className="text-xs leading-relaxed text-ink-500">
          元数据抓取顺序固定为：百度百科 → 起点中文网（百科失败时才回退起点）。
          全部失败时会用 AI 生成简介，并用生成的 SVG 封面兜底。
        </p>
      </AdminPanel>

      <Modal
        open={cleanupOpen}
        onOpenChange={setCleanupOpen}
        title="清理归档/合并书籍的 R2 文件"
        description="此操作不可撤销，但 D1 中的归档记录会保留。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setCleanupOpen(false)}>取消</Button>
            <Button variant="danger" size="sm" loading={cleanup.isPending} onClick={() => cleanup.mutate()}>
              确认清理
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs leading-relaxed text-ink-500">
          <p>
            将删除 <b className="text-ink-900">{storage.data?.archived.books || 0}</b> 本归档/合并书籍的原始文件、章节分块与封面，
            预计释放约 <b className="text-ink-900">{formatFileSize(storage.data?.archived.bytes || 0)}</b> 原文空间，分块与封面另计。
          </p>
          <p>清理后这些书无法直接恢复原文或封面；如果以后需要，只能重新导入。</p>
          <p>任务在后台分批执行，可在任务中心查看进度；处理完仍有剩余会自动继续。</p>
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
