import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Pencil, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { BookSummary, BookStatus } from '@inkseek/shared';
import { api, postJson, deleteRequest } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Pagination } from '../../components/ui/Pagination';
import { StatusBadge } from '../../components/ui/Badge';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

interface AdminBook extends BookSummary {
  fileFormat: string;
  rawFilename: string;
  sourceType: string;
}

interface AdminBooksResponse {
  items: AdminBook[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  book_count?: number;
}

interface CategoryFilterResponse {
  categories: AdminCategory[];
  uncategorizedCount: number;
}

const PAGE_SIZE = 20;

const STATUS_OPTIONS = [
  ['', '全部状态'],
  ['imported', '已导入'],
  ['parsing', '解析中'],
  ['parsed', '待补全'],
  ['enriching', '整理中'],
  ['pending_review', '待审核'],
  ['published', '已发布'],
  ['hidden', '已隐藏'],
  ['archived', '已归档'],
  ['failed', '失败']
] as const;

export function AdminBooksPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const q = params.get('q') || '';
  const status = params.get('status') || '';
  const format = params.get('format') || '';
  const rawCategory = params.get('category') || '';
  // 旧的「未分类」分类 slug 与合并后的无分类筛选指向同一批书
  const category = rawCategory === 'weifenlei' ? '__uncategorized__' : rawCategory;
  const page = Math.max(1, Number(params.get('page') || 1));
  const [keyword, setKeyword] = useState(q);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    details: string[];
    action: () => void;
  } | null>(null);

  useEffect(() => setKeyword(q), [q]);

  const categories = useQuery({
    queryKey: ['admin', 'categories', 'book-filter'],
    queryFn: () => api<CategoryFilterResponse>('/api/admin/categories?include=uncategorized'),
    staleTime: 300_000
  });

  const books = useQuery({
    queryKey: ['admin', 'books', q, status, format, category, page],
    queryFn: () =>
      api<AdminBooksResponse>(
        `/api/admin/books?${new URLSearchParams({
          q,
          page: String(page),
          pageSize: String(PAGE_SIZE),
          ...(status ? { status } : {}),
          ...(format ? { format } : {}),
          ...(category ? { category } : {})
        }).toString()}`
      )
  });

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin'] });
    setSelected(new Set());
  };

  const batch = useMutation({
    mutationFn: (action: string) => postJson('/api/admin/books/batch', { ids: [...selected], action }),
    onSuccess: async () => {
      toast.success('批量操作已提交');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '操作失败')
  });

  const single = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) => postJson(`/api/admin/books/${id}/${action}`),
    onSuccess: async () => {
      toast.success('操作完成');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '操作失败')
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteRequest(`/api/admin/books/${id}`),
    onSuccess: async () => {
      toast.success('书籍已删除');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '删除失败')
  });

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  }

  const allSelected = useMemo(
    () => Boolean(books.data?.items.length) && books.data!.items.every(item => selected.has(item.id)),
    [books.data, selected]
  );

  function toggleAll() {
    if (!books.data) return;
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(books.data.items.map(item => item.id)));
  }

  function toggleOne(id: string) {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div>
      <AdminPageHeader
        title="书籍管理"
        description="查看全部书目，按状态筛选，批量发布、隐藏、重新补全或删除。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={() => update('category', '__uncategorized__')}>
              只看未分类
            </Button>
            <Button variant="ghost" size="sm" onClick={() => update('status', 'pending_review')}>
              只看待审核
            </Button>
          </div>
        }
      />

      <AdminPanel>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <form
            onSubmit={event => {
              event.preventDefault();
              update('q', keyword);
            }}
            className="flex h-9 items-center gap-2 rounded-full border border-ink-900/10 bg-white/60 px-3"
          >
            <Search className="h-3.5 w-3.5 text-ink-300" />
            <input
              value={keyword}
              onChange={event => setKeyword(event.target.value)}
              placeholder="书名 / 作者 / 原文件名"
              className="w-48 bg-transparent text-xs outline-none placeholder:text-ink-300"
            />
          </form>
          <select className="input input-sm w-32" value={status} onChange={event => update('status', event.target.value)}>
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <select className="input input-sm w-28" value={format} onChange={event => update('format', event.target.value)}>
            <option value="">全部格式</option>
            <option value="txt">TXT</option>
            <option value="epub">EPUB</option>
            <option value="other">其他</option>
          </select>
          <select className="input input-sm w-36" value={category} onChange={event => update('category', event.target.value)}>
            <option value="">全部分类</option>
            <option value="__uncategorized__">未分类（{categories.data?.uncategorizedCount ?? 0}）</option>
            {categories.data?.categories
              .filter(item => item.slug !== 'weifenlei')
              .map(item => (
                <option key={item.id} value={item.slug}>
                  {item.name}（{item.book_count ?? 0}）
                </option>
              ))}
          </select>
          {selected.size ? (
            <div className="ml-auto flex flex-wrap items-center gap-1.5 rounded-full bg-ink-900 px-2 py-1 text-paper">
              <span className="px-1 text-[11px]">已选 {selected.size}</span>
              {(
                [
                  ['publish', '发布'],
                  ['hide', '隐藏'],
                  ['re-enrich', '重新补全'],
                  ['re-parse', '重新解析']
                ] as const
              ).map(([action, label]) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => batch.mutate(action)}
                  className="rounded-full px-2.5 py-1 text-[11px] transition hover:bg-paper/15"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  setConfirmState({
                    title: '批量删除书籍',
                    message: `确定删除选中的 ${selected.size} 本书？删除后无法恢复。`,
                    details: [
                      'D1：书籍记录、标签关联、别名、封面候选、补全记录、导入记录、搜索索引、AI 整理关联、读者书架记录',
                      'R2：原始文件、章节目录与全部分块、全部封面（含候选封面与占位封面）',
                      '如果只是想下架，请改用「隐藏」或「归档」'
                    ],
                    action: () => batch.mutate('delete')
                  })
                }
                className="rounded-full px-2.5 py-1 text-[11px] text-red-300 transition hover:bg-red-500/20"
              >
                删除
              </button>
            </div>
          ) : null}
        </div>

        {books.isLoading ? <LoadingBlock /> : null}
        {books.error ? <ErrorState message="书籍列表加载失败" retry={() => books.refetch()} /> : null}
        {books.data && !books.data.items.length ? <EmptyState title="没有符合条件的书" /> : null}

        {books.data && books.data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th className="w-8">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="全选" />
                    </th>
                    <th>书籍</th>
                    <th>作者</th>
                    <th>分类</th>
                    <th>格式</th>
                    <th>字数 / 章节</th>
                    <th>状态</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {books.data.items.map(book => (
                    <tr key={book.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(book.id)}
                          onChange={() => toggleOne(book.id)}
                          aria-label={`选择 ${book.title}`}
                        />
                      </td>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <img
                            src={book.coverUrl}
                            alt=""
                            className="h-11 w-8 shrink-0 rounded border border-ink-900/10 object-cover"
                            onError={event => {
                              if (!event.currentTarget.src.endsWith('/fallback-cover.svg')) event.currentTarget.src = '/fallback-cover.svg';
                            }}
                          />
                          <div className="min-w-0">
                            <Link to={`/admin/books/${book.id}`} className="line-clamp-1 font-medium text-ink-900 hover:text-vermilion">
                              {book.title}
                            </Link>
                            <p className="line-clamp-1 text-[10px] text-ink-300">{book.rawFilename}</p>
                          </div>
                        </div>
                      </td>
                      <td>{book.authorName || '—'}</td>
                      <td>{book.categoryName || '—'}</td>
                      <td className="uppercase">{book.fileFormat}</td>
                      <td className="whitespace-nowrap">{book.wordCount.toLocaleString()} / {book.chapterCount}</td>
                      <td><StatusBadge status={book.status as BookStatus} /></td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <Link to={`/admin/books/${book.id}`} className="btn-icon h-7 w-7" title="编辑" aria-label={`编辑《${book.title}》`}>
                            <Pencil className="h-3 w-3" />
                          </Link>
                          {book.status === 'published' ? (
                            <button
                              type="button"
                              className="btn-icon h-7 w-7"
                              title="隐藏"
                              aria-label={`隐藏《${book.title}》`}
                              onClick={() => single.mutate({ id: book.id, action: 'hide' })}
                            >
                              <EyeOff className="h-3 w-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-icon h-7 w-7"
                              title="发布"
                              aria-label={`发布《${book.title}》`}
                              onClick={() => single.mutate({ id: book.id, action: 'publish' })}
                            >
                              <Eye className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-icon h-7 w-7"
                            title="重新补全元数据"
                            aria-label={`重新补全《${book.title}》的元数据`}
                            onClick={() => single.mutate({ id: book.id, action: 're-enrich' })}
                          >
                            <RefreshCw className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            className="btn-icon h-7 w-7 text-red-500"
                            title="删除"
                            aria-label={`删除《${book.title}》`}
                            onClick={() =>
                              setConfirmState({
                                title: '删除书籍',
                                message: `确定删除《${book.title}》？删除后无法恢复。`,
                                details: [
                                  'D1：书籍记录、标签关联、别名、封面候选、补全记录、导入记录、搜索索引、AI 整理关联、读者书架记录',
                                  'R2：原始文件、章节目录与全部分块、全部封面（含候选封面与占位封面）',
                                  '如果只是想下架，请改用「隐藏」或「归档」'
                                ],
                                action: () => remove.mutate(book.id)
                              })
                            }
                          >
                            <Trash2 className="h-3 w-3" />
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
              total={books.data.total}
              onChange={next => update('page', String(next))}
            />
          </>
        ) : null}
      </AdminPanel>

      <Modal
        open={Boolean(confirmState)}
        onOpenChange={open => !open && setConfirmState(null)}
        title={confirmState?.title || ''}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmState(null)}>取消</Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                confirmState?.action();
                setConfirmState(null);
              }}
            >
              确认
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-ink-500">{confirmState?.message}</p>
          {confirmState?.details.length ? (
            <ul className="list-disc space-y-1.5 pl-5 text-[11px] leading-relaxed text-ink-400">
              {confirmState.details.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
