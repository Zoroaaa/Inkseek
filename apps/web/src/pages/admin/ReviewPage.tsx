import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Check, Pencil, RefreshCw } from 'lucide-react';
import type { BookSummary } from '@inkseek/shared';
import { api, postJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Pagination } from '../../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

const PAGE_SIZE = 20;

interface ReviewResponse {
  items: BookSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export function ReviewPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [minConfidence, setMinConfidence] = useState('');
  const [maxConfidence, setMaxConfidence] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);

  const review = useQuery({
    queryKey: ['admin', 'review', page, minConfidence, maxConfidence],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (minConfidence) params.set('minConfidence', String(Number(minConfidence) / 100));
      if (maxConfidence) params.set('maxConfidence', String(Number(maxConfidence) / 100));
      return api<ReviewResponse>(`/api/admin/review?${params.toString()}`);
    }
  });

  const books = useMemo(() => review.data?.items ?? [], [review.data]);
  const total = review.data?.total ?? 0;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin'] });

  const publish = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/books/${id}/publish`),
    onSuccess: async () => {
      toast.success('已发布');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '发布失败')
  });

  const archive = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/books/${id}/archive`),
    onSuccess: async () => {
      toast.success('已归档');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '归档失败')
  });

  const batch = useMutation({
    mutationFn: (action: 'publish' | 'archive') =>
      postJson<{ processed: number; failed: Array<{ id: string; error: string }> }>('/api/admin/books/batch', {
        ids: selected,
        action
      }),
    onSuccess: async (result, action) => {
      toast.success(
        `${action === 'publish' ? '发布' : '归档'} ${result.processed} 本${
          result.failed.length ? `，${result.failed.length} 本失败` : ''
        }`
      );
      setSelected([]);
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '批量操作失败')
  });

  const reenrich = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/books/${id}/re-enrich`, { forceReview: true }),
    onSuccess: async () => {
      toast.success('已重新入队');
      await refresh();
    }
  });

  useEffect(() => {
    setCursor(0);
  }, [review.data]);

  // 键盘审阅：J/K 移动，Enter 发布，A 归档
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      const current = books[cursor];
      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        setCursor(value => Math.min(books.length - 1, value + 1));
      } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setCursor(value => Math.max(0, value - 1));
      } else if (event.key === 'Enter' && current) {
        event.preventDefault();
        publish.mutate(current.id);
      } else if (event.key.toLowerCase() === 'a' && current) {
        event.preventDefault();
        archive.mutate(current.id);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [books, cursor]);

  const pageIds = books.map(book => book.id);
  const pageAllSelected = pageIds.length > 0 && pageIds.every(id => selected.includes(id));

  function toggle(id: string) {
    setSelected(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]));
  }

  function togglePage() {
    setSelected(current => {
      if (pageAllSelected) return current.filter(id => !pageIds.includes(id));
      return Array.from(new Set([...current, ...pageIds]));
    });
  }

  return (
    <div>
      <AdminPageHeader
        title="待审核"
        description="置信度不足的书会停在这里。确认元数据无误后发布，或回到编辑页手动修正。"
        actions={<Link to="/admin/books" className="btn-ghost btn-sm">全部书籍</Link>}
      />

      <AdminPanel className="mb-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[11px] text-ink-300">
            置信度下限（%）
            <input
              type="number"
              min={0}
              max={100}
              value={minConfidence}
              onChange={event => {
                setMinConfidence(event.target.value);
                setPage(1);
              }}
              className="input input-sm mt-1 w-24"
              placeholder="0"
            />
          </label>
          <label className="text-[11px] text-ink-300">
            置信度上限（%）
            <input
              type="number"
              min={0}
              max={100}
              value={maxConfidence}
              onChange={event => {
                setMaxConfidence(event.target.value);
                setPage(1);
              }}
              className="input input-sm mt-1 w-24"
              placeholder="100"
            />
          </label>
          <span className="pb-2 text-[11px] text-ink-300">
            共 {total} 本 · 已选 {selected.length} 本（可跨页）· J/K 移动、Enter 发布、A 归档
          </span>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={togglePage} disabled={!pageIds.length}>
              {pageAllSelected ? '取消本页全选' : '全选本页'}
            </Button>
            <Button size="sm" disabled={!selected.length || batch.isPending} onClick={() => batch.mutate('publish')}>
              <Check className="h-3.5 w-3.5" /> 批量发布（{selected.length}）
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!selected.length || batch.isPending}
              onClick={() => batch.mutate('archive')}
            >
              <Archive className="h-3.5 w-3.5" /> 批量归档
            </Button>
            {selected.length ? (
              <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
                清空选择
              </Button>
            ) : null}
          </div>
        </div>
      </AdminPanel>

      {review.isLoading ? <LoadingBlock /> : null}
      {review.error ? <ErrorState message="待审核列表加载失败" retry={() => review.refetch()} /> : null}
      {review.data && !books.length ? (
        <EmptyState
          title={total ? '当前置信度区间没有书' : '没有待审核的书'}
          description={total ? '调整置信度筛选范围试试。' : '所有书都已经处理完毕。'}
        />
      ) : null}

      <div className="space-y-3">
        {books.map((book, index) => (
          <div
            key={book.id}
            onClick={() => setCursor(index)}
            className={cn('rounded-2xl transition', cursor === index ? 'ring-2 ring-vermilion/40' : '')}
          >
            <AdminPanel className="!p-4">
              <div className="flex flex-col gap-4 sm:flex-row">
                <div className="flex shrink-0 items-start gap-2">
                  <input
                    type="checkbox"
                    checked={selected.includes(book.id)}
                    onChange={() => toggle(book.id)}
                    className="mt-1 h-4 w-4"
                    aria-label={`选择 ${book.title}`}
                  />
                  <img
                    src={book.coverUrl}
                    alt=""
                    className="h-28 w-20 rounded-lg border border-ink-900/10 object-cover"
                    onError={event => {
                      if (!event.currentTarget.src.endsWith('/fallback-cover.svg')) {
                        event.currentTarget.src = '/fallback-cover.svg';
                      }
                    }}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/admin/books/${book.id}`}
                      className="display text-lg font-bold text-ink-900 hover:text-vermilion"
                    >
                      {book.title}
                    </Link>
                    <span className="badge badge-accent">置信度 {(book.confidence * 100).toFixed(0)}%</span>
                    {book.categoryName ? <span className="badge">{book.categoryName}</span> : null}
                  </div>
                  <p className="mt-1 text-xs text-ink-300">
                    {book.authorName || '未知作者'} · {book.wordCount.toLocaleString()} 字 · {book.chapterCount} 章
                  </p>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-500">
                    {book.description || '没有简介'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => publish.mutate(book.id)}>
                      <Check className="h-3.5 w-3.5" /> 确认发布
                    </Button>
                    <Link to={`/admin/books/${book.id}`} className="btn-ghost btn-sm">
                      <Pencil className="h-3.5 w-3.5" /> 编辑
                    </Link>
                    <Button variant="ghost" size="sm" onClick={() => reenrich.mutate(book.id)} title="基于现有章节重新抓取与补全元数据">
                      <RefreshCw className="h-3.5 w-3.5" /> 重新补全
                    </Button>
                    <Link to={`/book/${book.id}`} target="_blank" className="btn-ghost btn-sm">
                      预览
                    </Link>
                  </div>
                </div>
              </div>
            </AdminPanel>
          </div>
        ))}
      </div>

      {total > PAGE_SIZE ? (
        <Pagination className="mt-5" page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      ) : null}
    </div>
  );
}
