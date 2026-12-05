import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Eye,
  EyeOff,
  GitMerge,
  ImagePlus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Unlock
} from 'lucide-react';
import { WRITING_STYLES, type BookDetail, type CategoryItem } from '@inkseek/shared';
import { formatDate, formatFileSize } from '@inkseek/shared';
import { api, patchJson, postJson, deleteRequest, uploadFile } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/Badge';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

export function AdminBookEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const coverInput = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeKeyword, setMergeKeyword] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [form, setForm] = useState({
    title: '',
    authorName: '',
    categoryId: '',
    tags: '',
    description: '',
    serialStatus: 'unknown',
    writingStyles: [] as string[],
    rating: ''
  });

  const book = useQuery({
    queryKey: ['admin', 'book', id],
    queryFn: () => api<BookDetail>(`/api/admin/books/${id}`),
    enabled: Boolean(id)
  });

  const categories = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () => api<CategoryItem[]>('/api/admin/categories')
  });

  const site = useQuery({
    queryKey: ['site'],
    queryFn: () => api<{ writingStyles?: string[] }>('/api/site'),
    staleTime: 300_000
  });
  const writingStyles = site.data?.writingStyles?.length ? site.data.writingStyles : WRITING_STYLES;

  const mergeSearch = useQuery({
    queryKey: ['admin', 'merge-search', mergeKeyword],
    queryFn: () =>
      api<{ items: Array<{ id: string; title: string; authorName: string | null }> }>(
        `/api/admin/books?q=${encodeURIComponent(mergeKeyword.trim())}&pageSize=8`
      ),
    enabled: mergeOpen && mergeKeyword.trim().length > 0
  });

  const merge = useMutation({
    mutationFn: (targetId: string) => postJson(`/api/admin/books/merge`, { sourceId: id, targetId }),
    onSuccess: async (_data, targetId) => {
      toast.success('已合并到目标书籍');
      await refresh();
      navigate(`/admin/books/${targetId}`);
    },
    onError: error => toast.error(error instanceof Error ? error.message : '合并失败')
  });

  useEffect(() => {
    if (!book.data) return;
    setForm({
      title: book.data.title,
      authorName: book.data.authorName || '',
      categoryId: book.data.categoryId || '',
      tags: book.data.tags.join(', '),
      description: book.data.description || '',
      serialStatus: book.data.serialStatus,
      writingStyles:
        book.data.writingStyles?.length
          ? book.data.writingStyles
          : book.data.writingStyle
            ? [book.data.writingStyle]
            : [],
      rating: book.data.rating === null ? '' : String(book.data.rating)
    });
  }, [book.data]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin'] }),
      queryClient.invalidateQueries({ queryKey: ['book', id] })
    ]);
  };

  const save = useMutation({
    mutationFn: () =>
      patchJson(`/api/admin/books/${id}`, {
        title: form.title,
        authorName: form.authorName || null,
        categoryId: form.categoryId || null,
        tags: form.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean),
        description: form.description || null,
        serialStatus: form.serialStatus,
        writingStyles: form.writingStyles,
        rating: form.rating === '' ? null : Number(form.rating)
      }),
    onSuccess: async () => {
      toast.success('已保存');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '保存失败')
  });

  const action = useMutation({
    mutationFn: (name: string) => postJson(`/api/admin/books/${id}/${name}`),
    onSuccess: async () => {
      toast.success('操作已提交');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '操作失败')
  });

  const remove = useMutation({
    mutationFn: () => deleteRequest(`/api/admin/books/${id}`),
    onSuccess: async () => {
      toast.success('书籍已删除');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
      navigate('/admin/books');
    }
  });

  const selectCover = useMutation({
    mutationFn: (candidateId: string) => postJson(`/api/admin/books/${id}/cover/select`, { candidateId }),
    onSuccess: async () => {
      toast.success('封面已切换');
      await refresh();
    }
  });

  const uploadCover = useMutation({
    mutationFn: (file: File) => uploadFile(`/api/admin/books/${id}/cover`, file),
    onSuccess: async () => {
      toast.success('封面上传成功');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '上传失败')
  });

  const unlock = useMutation({
    mutationFn: () => postJson(`/api/admin/books/${id}/unlock`, { fields: null }),
    onSuccess: async () => {
      toast.success('已解除字段锁定');
      await refresh();
    }
  });

  if (book.isLoading) return <LoadingBlock label="正在读取书籍" />;
  if (book.error || !book.data) return <ErrorState message="书籍不存在" retry={() => book.refetch()} />;

  const data = book.data;
  const locks = Array.isArray((data.metadata as { fieldLocks?: unknown }).fieldLocks)
    ? ((data.metadata as { fieldLocks?: string[] }).fieldLocks || [])
    : [];

  return (
    <div>
      <AdminPageHeader
        title={data.title}
        description={`原文件名：${data.rawFilename || '—'}`}
        actions={
          <>
            <Link to="/admin/books" className="btn-ghost btn-sm">
              <ArrowLeft className="h-3.5 w-3.5" /> 返回列表
            </Link>
            {data.status === 'published' ? (
              <Button variant="ghost" size="sm" onClick={() => action.mutate('hide')}>
                <EyeOff className="h-3.5 w-3.5" /> 下架
              </Button>
            ) : (
              <Button size="sm" onClick={() => action.mutate('publish')}>
                <Eye className="h-3.5 w-3.5" /> 发布
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => action.mutate('re-enrich')}>
              <Sparkles className="h-3.5 w-3.5" /> 重跑 AI
            </Button>
            <Button variant="ghost" size="sm" onClick={() => action.mutate('re-parse')}>
              <RefreshCw className="h-3.5 w-3.5" /> 重解析
            </Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-4">
          <AdminPanel title="元数据" description="手动修改的字段会被锁定，重跑 AI 时不会被覆盖。">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="书名" className="sm:col-span-2">
                <Input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} />
              </Field>
              <Field label="作者">
                <Input value={form.authorName} onChange={event => setForm({ ...form, authorName: event.target.value })} />
              </Field>
              <Field label="分类">
                <Select value={form.categoryId} onChange={event => setForm({ ...form, categoryId: event.target.value })}>
                  <option value="">未分类</option>
                  {categories.data?.map(category => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="标签" hint="用逗号分隔，最多 12 个">
                <Input value={form.tags} onChange={event => setForm({ ...form, tags: event.target.value })} />
              </Field>
              <Field label="连载状态">
                <Select value={form.serialStatus} onChange={event => setForm({ ...form, serialStatus: event.target.value })}>
                  <option value="unknown">未知</option>
                  <option value="completed">完结</option>
                  <option value="ongoing">连载中</option>
                </Select>
              </Field>
              <Field label="文风" className="sm:col-span-2">
                <div className="flex flex-wrap gap-2">
                  {writingStyles.map(style => {
                    const active = form.writingStyles.includes(style);
                    return (
                      <button
                        key={style}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            writingStyles: active
                              ? form.writingStyles.filter(item => item !== style)
                              : form.writingStyles.length >= 3
                                ? form.writingStyles
                                : [...form.writingStyles, style]
                          })
                        }
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-xs transition',
                          active
                            ? 'border-jade bg-jade/10 text-jade'
                            : 'border-ink-900/15 bg-white/40 text-ink-500 hover:border-ink-900/30'
                        )}
                      >
                        {style}
                      </button>
                    );
                  })}
                </div>
                <span className="mt-1 block text-[10px] text-ink-300">最多 3 个，按点击顺序保存；手动修改后 AI 不再覆盖。</span>
              </Field>
              <Field label="评分（0-10）">
                <Input
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={form.rating}
                  onChange={event => setForm({ ...form, rating: event.target.value })}
                />
              </Field>
              <Field label="简介" className="sm:col-span-2">
                <Textarea
                  rows={8}
                  value={form.description}
                  onChange={event => setForm({ ...form, description: event.target.value })}
                  placeholder="支持纯文本；AI 生成的简介也可以在这里修改。"
                />
              </Field>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button loading={save.isPending} onClick={() => save.mutate()}>
                <Save className="h-4 w-4" /> 保存修改
              </Button>
              {locks.length ? (
                <Button variant="ghost" onClick={() => unlock.mutate()}>
                  <Unlock className="h-4 w-4" /> 解除锁定（{locks.length}）
                </Button>
              ) : null}
              <span className="text-[11px] text-ink-300">已锁定：{locks.length ? locks.join('、') : '无'}</span>
            </div>
          </AdminPanel>

          <AdminPanel title="处理记录" description="每次解析、抓取与 AI 调用都会留痕">
            {data.enrichment?.length ? (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {data.enrichment.map(run => (
                  <div key={run.id} className="rounded-lg border border-ink-900/[0.06] bg-white/50 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink-700">
                        {run.stage} · {run.provider || 'local'} {run.model ? `· ${run.model}` : ''}
                      </span>
                      <span className={cn('text-[10px]', run.status === 'ok' ? 'text-jade' : 'text-red-600')}>
                        {run.status} {run.confidence !== null ? `· ${(run.confidence * 100).toFixed(0)}%` : ''}
                      </span>
                    </div>
                    {run.error ? <p className="mt-1 text-[10px] text-red-600">{run.error}</p> : null}
                    <p className="mt-1 text-[10px] text-ink-300">{new Date(run.createdAt).toLocaleString()}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-ink-300">还没有处理记录。</p>
            )}
          </AdminPanel>
        </div>

        <div className="space-y-4">
          <AdminPanel
            title="封面"
            actions={
              <>
                <input
                  ref={coverInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) uploadCover.mutate(file);
                    event.target.value = '';
                  }}
                />
                <button type="button" className="btn-ghost btn-sm" onClick={() => coverInput.current?.click()}>
                  <ImagePlus className="h-3.5 w-3.5" /> 上传
                </button>
              </>
            }
          >
            <div className="mx-auto w-40 overflow-hidden rounded-xl border border-ink-900/10 bg-paper-2">
              <img
                src={data.coverUrl}
                alt={data.title}
                className="aspect-[3/4] w-full object-cover"
                onError={event => {
                  if (!event.currentTarget.src.endsWith('/fallback-cover.svg')) event.currentTarget.src = '/fallback-cover.svg';
                }}
              />
            </div>
            {data.coverCandidates?.length ? (
              <div className="mt-4 grid grid-cols-4 gap-2">
                {data.coverCandidates.map(candidate => (
                  <button
                    key={candidate.id}
                    type="button"
                    onClick={() => selectCover.mutate(candidate.id)}
                    className={cn(
                      'group relative overflow-hidden rounded-lg border-2 transition',
                      candidate.selected ? 'border-vermilion' : 'border-transparent hover:border-ink-900/20'
                    )}
                    title={`${candidate.source} · ${(candidate.score * 100).toFixed(0)}%`}
                  >
                    <img src={candidate.coverUrl} alt="" className="aspect-[3/4] w-full object-cover" />
                    {candidate.selected ? (
                      <span className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-vermilion text-white">
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </AdminPanel>

          <AdminPanel title="书籍信息">
            <dl className="space-y-2.5 text-xs">
              {[
                ['状态', <StatusBadge key="status" status={data.status} />],
                ['置信度', `${(data.confidence * 100).toFixed(0)}%`],
                ['格式 / 大小', `${data.fileFormat.toUpperCase()} · ${formatFileSize(data.fileSize)}`],
                ['存储文件名', data.storedFilename || '—'],
                ['文风来源', data.writingStyleSource || '—'],
                ['章节 / 字数', `${data.chapterCount} 章 · ${data.wordCount.toLocaleString()} 字`],
                ['来源', data.sourceType || '—'],
                ['源路径', data.sourcePath || '—'],
                ['上架时间', formatDate(data.publishedAt)]
              ].map(([label, value]) => (
                <div key={String(label)} className="flex items-start justify-between gap-3 border-b border-ink-900/[0.05] pb-2 last:border-0">
                  <dt className="text-ink-300">{label}</dt>
                  <dd className="max-w-[60%] break-all text-right font-medium text-ink-700">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to={`/book/${data.id}`} className="btn-ghost btn-sm" target="_blank">
                <BookOpen className="h-3.5 w-3.5" /> 前台查看
              </Link>
              <a href={`/api/admin/books/${data.id}`} className="btn-ghost btn-sm" target="_blank">API</a>
            </div>
          </AdminPanel>

          <AdminPanel title="危险操作">
            <p className="text-[11px] leading-relaxed text-ink-300">
              合并会把当前书归档，并把标题、标签与缺失字段补到目标书籍。删除会同时移除 D1 记录、原始文件、派生章节与封面，不可恢复。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={() => setMergeOpen(true)}>
                <GitMerge className="h-3.5 w-3.5" /> 合并到另一本
              </Button>
              <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5" /> 删除这本书
              </Button>
            </div>
          </AdminPanel>
        </div>
      </div>

      <Modal
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="删除书籍"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>取消</Button>
            <Button variant="danger" size="sm" loading={remove.isPending} onClick={() => remove.mutate()}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-500">
          确定删除《{data.title}》？原始文件、章节与封面都会被删除。
        </p>
      </Modal>

      <Modal
        open={mergeOpen}
        onOpenChange={open => {
          setMergeOpen(open);
          if (!open) {
            setMergeKeyword('');
            setMergeTargetId('');
          }
        }}
        title="合并到另一本书"
        description="当前书会被归档，书籍文件不会转移；请在目标书中重新触发解析/补全。"
        wide
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setMergeOpen(false)}>取消</Button>
            <Button
              size="sm"
              disabled={!mergeTargetId}
              loading={merge.isPending}
              onClick={() => merge.mutate(mergeTargetId)}
            >
              确认合并
            </Button>
          </>
        }
      >
        <Input
          value={mergeKeyword}
          onChange={event => {
            setMergeKeyword(event.target.value);
            setMergeTargetId('');
          }}
          placeholder="搜索目标书名或作者"
          autoFocus
        />
        <div className="mt-3 max-h-72 space-y-1 overflow-y-auto">
          {mergeSearch.data?.items
            .filter(item => item.id !== data.id)
            .map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setMergeTargetId(item.id)}
                className={cn(
                  'flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition',
                  mergeTargetId === item.id
                    ? 'border-vermilion bg-vermilion/5 text-vermilion-dark'
                    : 'border-transparent bg-white/45 text-ink-700 hover:border-ink-900/15'
                )}
              >
                <span className="min-w-0">
                  <span className="line-clamp-1 font-medium">{item.title}</span>
                  <span className="text-[10px] text-ink-300">{item.authorName || '佚名'}</span>
                </span>
                {mergeTargetId === item.id ? <Check className="h-4 w-4 shrink-0" /> : null}
              </button>
            ))}
          {mergeKeyword.trim() && !mergeSearch.isLoading && !mergeSearch.data?.items.length ? (
            <p className="py-6 text-center text-xs text-ink-300">没有找到目标书籍。</p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
