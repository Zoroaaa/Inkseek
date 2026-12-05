import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { CategoryItem, SearchResult } from '@inkseek/shared';
import { api } from '../lib/api';
import { BookGrid } from '../components/books/BookGrid';
import { Pagination } from '../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/State';

export function CategoryPage() {
  const { slug = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page') || 1));

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['category', slug, page],
    queryFn: () =>
      api<{ category: CategoryItem; result: SearchResult }>(
        `/api/categories/${slug}?page=${page}&pageSize=30`
      ),
    enabled: Boolean(slug)
  });

  if (isLoading) return <div className="container-page py-16"><LoadingBlock /></div>;
  if (error || !data)
    return <div className="container-page py-16"><ErrorState message="分类不存在" retry={() => refetch()} /></div>;

  return (
    <div className="container-page py-12">
      <p className="eyebrow mb-3">Category</p>
      <h1 className="display text-4xl font-bold text-ink-900">{data.category.name}</h1>
      <p className="mt-2 text-sm text-ink-300">
        {data.category.description || '这个分类下的全部作品'} · 共 {data.result.total} 本
      </p>
      <div className="mt-4 flex gap-3 text-xs">
        <Link to="/search" className="link-underline text-ink-500">返回全部搜索</Link>
        <span className="text-ink-300">/</span>
        <Link to="/" className="link-underline text-ink-500">首页</Link>
      </div>

      {data.result.items.length ? (
        <>
          <BookGrid books={data.result.items} className="mt-10" />
          <Pagination
            className="mt-10"
            page={page}
            pageSize={data.result.pageSize}
            total={data.result.total}
            onChange={next => setParams({ page: String(next) })}
          />
        </>
      ) : (
        <div className="mt-10">
          <EmptyState title="这个分类还没有书" description="去后台给书分配分类，或换一个分类看看。" />
        </div>
      )}
    </div>
  );
}
