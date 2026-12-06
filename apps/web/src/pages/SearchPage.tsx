import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { SlidersHorizontal } from 'lucide-react';
import type { CategoryItem, SearchResult, TagItem } from '@inkseek/shared';
import { api } from '../lib/api';
import { SearchBar } from '../components/search/SearchBar';
import { BookListItem } from '../components/books/BookCard';
import { Pagination } from '../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/State';
import { cn } from '../lib/cn';

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const page = Math.max(1, Number(params.get('page') || 1));
  const category = params.get('category') || '';
  const tag = params.get('tag') || '';
  const status = params.get('status') || '';
  const sort = params.get('sort') || 'relevance';

  const search = useQuery({
    queryKey: ['search', q, page, category, tag, status, sort],
    queryFn: () =>
      api<SearchResult>(
        `/api/search?${new URLSearchParams({
          q,
          page: String(page),
          pageSize: '20',
          sort,
          ...(category ? { category } : {}),
          ...(tag ? { tag } : {}),
          ...(status ? { status } : {})
        }).toString()}`
      ),
    placeholderData: keepPreviousData
  });

  const tags = useQuery({
    queryKey: ['tags'],
    queryFn: () => api<TagItem[]>('/api/tags'),
    staleTime: 300_000
  });

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api<CategoryItem[]>('/api/categories'),
    staleTime: 300_000
  });

  const activeCategory = useMemo(
    () => categories.data?.find(item => item.slug === category),
    [categories.data, category]
  );

  const activeTag = useMemo(
    () => tags.data?.find(item => item.slug === tag),
    [tags.data, tag]
  );

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  }

  const result = search.data;

  return (
    <div className="container-page py-10">
      <div className="mx-auto max-w-5xl">
        <div className="max-w-3xl">
          <p className="eyebrow mb-3">Search</p>
          <h1 className="display text-3xl font-bold text-ink-900 sm:text-4xl">
            {q ? (
              <>
                “<span className="text-vermilion">{q}</span>” 的搜索结果
              </>
            ) : activeCategory ? (
              `${activeCategory.name}分类`
            ) : activeTag ? (
              `标签：${activeTag.name}`
            ) : (
              '全部书籍'
            )}
          </h1>
          <SearchBar defaultValue={q} size="lg" className="mt-6" />
        </div>

      <div className="mt-10 flex flex-col gap-6 lg:flex-row">
        <aside className="w-full shrink-0 lg:w-56">
          <div className="card p-4">
            <p className="mb-3 flex items-center gap-2 text-xs font-semibold text-ink-500">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              筛选
            </p>
            <label className="label">分类</label>
            <select className="input input-sm mb-3" value={category} onChange={event => update('category', event.target.value)}>
              <option value="">全部分类</option>
              {categories.data?.map(item => (
                <option key={item.id} value={item.slug}>
                  {item.name}（{item.bookCount}）
                </option>
              ))}
            </select>

            <label className="label">标签</label>
            <select className="input input-sm mb-3" value={tag} onChange={event => update('tag', event.target.value)}>
              <option value="">全部标签</option>
              {tags.data?.filter(item => item.bookCount > 0).map(item => (
                <option key={item.id} value={item.slug}>
                  {item.name}（{item.bookCount}）
                </option>
              ))}
            </select>

            <label className="label">连载状态</label>
            <select className="input input-sm mb-3" value={status} onChange={event => update('status', event.target.value)}>
              <option value="">全部</option>
              <option value="completed">完结</option>
              <option value="ongoing">连载中</option>
            </select>

            <label className="label">排序</label>
            <select className="input input-sm" value={sort} onChange={event => update('sort', event.target.value)}>
              <option value="relevance">相关度</option>
              <option value="latest">最近上架</option>
              <option value="popular">最多阅读</option>
              <option value="words">字数最多</option>
            </select>

            {(category || tag || status || sort !== 'relevance') && (
              <button
                type="button"
                onClick={() => setParams(q ? { q } : {})}
                className="mt-4 w-full text-center text-[11px] text-vermilion hover:underline"
              >
                清除筛选
              </button>
            )}
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <div className="mb-4 flex items-center justify-between text-xs text-ink-300">
            <span>
              {result ? (
                <>
                  找到 <strong className="text-ink-900">{result.total}</strong> 本
                  {result.took ? ` · ${result.took}ms` : ''}
                </>
              ) : (
                '正在检索…'
              )}
            </span>
            <span className={cn('badge', q && 'badge-accent')}>{q ? '关键词' : '全部'}</span>
          </div>

          {search.isLoading ? <LoadingBlock label="正在检索书库" /> : null}
          {search.error ? <ErrorState message={(search.error as Error).message} retry={() => search.refetch()} /> : null}

          {result && result.items.length === 0 ? (
            <EmptyState
              title="没有找到匹配的书"
              description="换个书名、作者或更短的关键词试试。也可能是这本书还没有入库。"
            />
          ) : null}

          {result && result.items.length > 0 ? (
            <div className="divide-y divide-ink-900/[0.06] rounded-2xl border border-ink-900/10 bg-white/35 p-2">
              {result.items.map(book => (
                <BookListItem key={book.id} book={book} />
              ))}
            </div>
          ) : null}

          {result ? (
            <Pagination
              className="mt-8"
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
              onChange={next => update('page', String(next))}
            />
          ) : null}
        </div>
      </div>
    </div>
    </div>
  );
}
