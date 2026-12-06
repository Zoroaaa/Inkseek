import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookMarked, BookOpen, Cloud, Clock, Heart, RefreshCw, Trash2 } from 'lucide-react';
import { useAuthStatus } from '../hooks/useAuth';
import { useReaderStore } from '../stores/reader';
import {
  deleteShelfEntryIfAuthenticated,
  pushShelfEntryIfAuthenticated,
  syncBookshelfWithServer
} from '../lib/bookshelf';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/State';
import { toast } from '../stores/toast';
import { cn } from '../lib/cn';

const FALLBACK = '/fallback-cover.svg';

function formatRelativeTime(ms: number | null): string {
  if (!ms) return '尚未阅读';
  const diff = Math.max(0, Date.now() - ms);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(ms).toLocaleDateString('zh-CN');
}

export function ShelfPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'favorites';
  const auth = useAuthStatus();
  const shelf = useReaderStore(state => state.shelf);
  const toggleFavorite = useReaderStore(state => state.toggleFavorite);
  const removeFromShelf = useReaderStore(state => state.removeFromShelf);
  const [syncing, setSyncing] = useState(false);

  const isAuthenticated = Boolean(auth.data?.authenticated);

  useEffect(() => {
    if (!isAuthenticated) return;
    syncBookshelfWithServer().catch(() => undefined);
  }, [isAuthenticated]);

  const entries = useMemo(() => Object.values(shelf), [shelf]);
  const favorites = useMemo(
    () =>
      entries
        .filter(item => item.isFavorite)
        .sort((a, b) => (b.lastReadAt ?? b.updatedAt) - (a.lastReadAt ?? a.updatedAt)),
    [entries]
  );
  const history = useMemo(
    () =>
      entries
        .filter(item => item.lastReadAt !== null && item.lastChapter !== null)
        .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0)),
    [entries]
  );

  const visibleList = tab === 'favorites' ? favorites : history;

  function setTab(next: 'favorites' | 'history') {
    const nextParams = new URLSearchParams(params);
    if (next === 'favorites') nextParams.delete('tab');
    else nextParams.set('tab', next);
    setParams(nextParams, { replace: true });
  }

  async function handleManualSync() {
    setSyncing(true);
    try {
      await syncBookshelfWithServer();
      toast.success('云端书架同步完成');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '同步失败');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="container-page py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Bookshelf</p>
          <h1 className="display mt-1 text-3xl font-bold text-ink-900 sm:text-4xl">我的书架</h1>
          <p className="mt-2 text-xs text-ink-400">
            {isAuthenticated
              ? '已开启账号云端同步，收藏与阅读进度会在多设备间自动合并。'
              : '当前为本地浏览器缓存模式（无需登录即可使用）；登录账号后可跨设备云端同步。'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated ? (
            <Button variant="ghost" size="sm" onClick={handleManualSync} disabled={syncing}>
              <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />
              {syncing ? '同步中…' : '云端同步'}
            </Button>
          ) : (
            <Link to="/login?redirect=/shelf" className="btn-ink btn-sm">
              <Cloud className="h-3.5 w-3.5" /> 登录同步云端
            </Link>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-ink-900/10 bg-white/50 p-1">
          <button
            type="button"
            onClick={() => setTab('favorites')}
            className={cn(
              'flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition',
              tab === 'favorites' ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:text-ink-900'
            )}
          >
            <BookMarked className="h-3.5 w-3.5" />
            收藏书架（{favorites.length}）
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={cn(
              'flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition',
              tab === 'history' ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:text-ink-900'
            )}
          >
            <Clock className="h-3.5 w-3.5" />
            最近阅读（{history.length}）
          </button>
        </div>

        <Badge className={isAuthenticated ? 'badge-jade' : ''}>
          {isAuthenticated ? '云端同步已连接' : '本地缓存模式'}
        </Badge>
      </div>

      <div className="mt-6">
        {visibleList.length === 0 ? (
          <EmptyState
            title={tab === 'favorites' ? '书架里还没有收藏书籍' : '还没有阅读记录'}
            description={
              tab === 'favorites'
                ? '去书库找一本喜欢的书，在书籍详情页点击「加入书架」即可保存在这里。'
                : '点开任意章节阅读后，系统会自动为你记住上次阅读位置。'
            }
            action={
              <Link to="/search" className="btn-primary btn-sm">
                去书库找书
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleList.map(item => {
              const targetChapter = item.lastChapter ?? 0;
              return (
                <div
                  key={item.bookId}
                  className="card flex gap-4 p-4 transition hover:border-ink-900/20"
                >
                  <Link
                    to={`/book/${item.bookId}`}
                    className="h-28 w-20 shrink-0 overflow-hidden rounded-lg border border-ink-900/10 bg-paper-2"
                  >
                    <img
                      src={item.coverUrl || FALLBACK}
                      alt={item.title || '书籍封面'}
                      className="h-full w-full object-cover"
                      onError={event => {
                        if (!event.currentTarget.src.endsWith(FALLBACK)) event.currentTarget.src = FALLBACK;
                      }}
                    />
                  </Link>
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <Link
                        to={`/book/${item.bookId}`}
                        className="display line-clamp-1 text-base font-bold text-ink-900 hover:text-vermilion"
                      >
                        {item.title || `书籍 ${item.bookId}`}
                      </Link>
                      <p className="mt-0.5 line-clamp-1 text-xs text-ink-400">
                        {item.authorName || '佚名'}
                      </p>
                      <p className="mt-1.5 line-clamp-1 text-xs text-ink-500">
                        {item.lastChapter !== null
                          ? item.chapterTitle
                            ? `读至：${item.chapterTitle}`
                            : `读至第 ${item.lastChapter + 1} 章`
                          : '尚未开始阅读'}
                      </p>
                      <p className="mt-0.5 text-[10px] text-ink-300">
                        {formatRelativeTime(item.lastReadAt)}
                      </p>
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                      <Link
                        to={`/read/${item.bookId}/${targetChapter}`}
                        className="btn-ink btn-sm flex-1 py-1.5 text-xs"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        {item.lastChapter !== null ? '继续阅读' : '开始阅读'}
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = toggleFavorite({ bookId: item.bookId });
                          pushShelfEntryIfAuthenticated(updated, isAuthenticated);
                          toast.success(updated.isFavorite ? '已加入书架' : '已移出收藏');
                        }}
                        className={cn(
                          'btn-icon h-8 w-8',
                          item.isFavorite && 'border-vermilion/30 bg-vermilion/10 text-vermilion'
                        )}
                        title={item.isFavorite ? '取消收藏' : '加入收藏'}
                        aria-label={item.isFavorite ? '取消收藏' : '加入收藏'}
                      >
                        <Heart className={cn('h-3.5 w-3.5', item.isFavorite && 'fill-current')} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeFromShelf(item.bookId);
                          deleteShelfEntryIfAuthenticated(item.bookId, isAuthenticated);
                          toast.success('已移除记录');
                        }}
                        className="btn-icon h-8 w-8 text-ink-300 hover:text-red-500"
                        title="移除记录"
                        aria-label="移除记录"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
