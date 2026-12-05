import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, RefreshCw } from 'lucide-react';
import type { BookSummary } from '@inkseek/shared';
import { api, postJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';

export function ReviewPage() {
  const queryClient = useQueryClient();
  const review = useQuery({
    queryKey: ['admin', 'review'],
    queryFn: () => api<BookSummary[]>('/api/admin/review')
  });

  const publish = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/books/${id}/publish`),
    onSuccess: async () => {
      toast.success('已发布');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    }
  });

  const reenrich = useMutation({
    mutationFn: (id: string) => postJson(`/api/admin/books/${id}/re-enrich`, { forceReview: true }),
    onSuccess: async () => {
      toast.success('已重新入队');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    }
  });

  return (
    <div>
      <AdminPageHeader
        title="待审核"
        description="置信度不足的书会停在这里。确认元数据无误后发布，或回到编辑页手动修正。"
        actions={<Link to="/admin/books" className="btn-ghost btn-sm">全部书籍</Link>}
      />

      {review.isLoading ? <LoadingBlock /> : null}
      {review.error ? <ErrorState message="待审核列表加载失败" retry={() => review.refetch()} /> : null}
      {review.data && !review.data.length ? (
        <EmptyState title="没有待审核的书" description="所有书都已经处理完毕。" />
      ) : null}

      <div className="space-y-3">
        {review.data?.map(book => (
          <AdminPanel key={book.id} className="!p-4">
            <div className="flex flex-col gap-4 sm:flex-row">
              <img
                src={book.coverUrl}
                alt=""
                className="h-28 w-20 shrink-0 rounded-lg border border-ink-900/10 object-cover"
                onError={event => {
                  if (!event.currentTarget.src.endsWith('/fallback-cover.svg')) event.currentTarget.src = '/fallback-cover.svg';
                }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/admin/books/${book.id}`} className="display text-lg font-bold text-ink-900 hover:text-vermilion">
                    {book.title}
                  </Link>
                  <span className="badge badge-accent">置信度 {(book.confidence * 100).toFixed(0)}%</span>
                  {book.categoryName ? <span className="badge">{book.categoryName}</span> : null}
                </div>
                <p className="mt-1 text-xs text-ink-300">
                  {book.authorName || '未知作者'} · {book.wordCount.toLocaleString()} 字 · {book.chapterCount} 章
                </p>
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-500">{book.description || '没有简介'}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => publish.mutate(book.id)}>
                    <Check className="h-3.5 w-3.5" /> 确认发布
                  </Button>
                  <Link to={`/admin/books/${book.id}`} className="btn-ghost btn-sm">
                    <Pencil className="h-3.5 w-3.5" /> 编辑
                  </Link>
                  <Button variant="ghost" size="sm" onClick={() => reenrich.mutate(book.id)}>
                    <RefreshCw className="h-3.5 w-3.5" /> 重跑 AI
                  </Button>
                  <Link to={`/book/${book.id}`} target="_blank" className="btn-ghost btn-sm">预览</Link>
                </div>
              </div>
            </div>
          </AdminPanel>
        ))}
      </div>
    </div>
  );
}
