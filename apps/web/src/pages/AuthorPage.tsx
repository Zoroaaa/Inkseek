import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { User } from 'lucide-react';
import type { AuthorDetail } from '@inkseek/shared';
import { api } from '../lib/api';
import { BookGrid } from '../components/books/BookGrid';
import { ErrorState, LoadingBlock } from '../components/ui/State';

export function AuthorPage() {
  const { id = '' } = useParams();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['author', id],
    queryFn: () => api<AuthorDetail>(`/api/authors/${id}`),
    enabled: Boolean(id)
  });

  if (isLoading) return <div className="container-page py-16"><LoadingBlock /></div>;
  if (error || !data)
    return <div className="container-page py-16"><ErrorState message="作者不存在" retry={() => refetch()} /></div>;

  return (
    <div className="container-page py-12">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
        <div className="grid h-20 w-20 place-items-center rounded-full border border-ink-900/10 bg-ink-900 text-2xl font-bold text-paper">
          {data.name.slice(0, 1)}
        </div>
        <div>
          <p className="eyebrow mb-2">Author</p>
          <h1 className="display text-4xl font-bold text-ink-900">{data.name}</h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-300">
            <User className="h-3.5 w-3.5" /> {data.bookCount} 本作品
            {data.aliases.length ? <span>· 别名：{data.aliases.join('、')}</span> : null}
          </p>
        </div>
      </div>

      {data.bio ? (
        <p className="mt-6 max-w-3xl whitespace-pre-wrap text-sm leading-7 text-ink-700">{data.bio}</p>
      ) : null}

      <div className="mt-10 flex items-center justify-between">
        <h2 className="display text-2xl font-bold text-ink-900">作品</h2>
        <Link to="/search" className="link-underline text-xs text-ink-500">返回搜索</Link>
      </div>
      <BookGrid books={data.books} className="mt-6" />
    </div>
  );
}
