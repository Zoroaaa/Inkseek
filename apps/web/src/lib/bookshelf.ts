import type { BookshelfBookItem, BookshelfSyncItem } from '@inkseek/shared';
import { deleteRequest, putJson } from './api';
import { useReaderStore, type LocalShelfEntry } from '../stores/reader';

function toSyncItem(entry: LocalShelfEntry): BookshelfSyncItem {
  return {
    bookId: entry.bookId,
    isFavorite: entry.isFavorite,
    lastChapter: entry.lastChapter,
    scrollRatio: entry.scrollRatio ?? 0,
    lastReadAt: entry.lastReadAt,
    updatedAt: entry.updatedAt
  };
}

/** 将本地书架与登录账号云端书架双向合并。 */
export async function syncBookshelfWithServer(): Promise<BookshelfBookItem[]> {
  const store = useReaderStore.getState();
  const items = Object.values(store.shelf).map(toSyncItem);
  const merged = await putJson<BookshelfBookItem[]>('/api/user/bookshelf/sync', { items });
  store.mergeServerShelf(merged);
  return merged;
}

/** 登录状态下把单本书的收藏/阅读进度同步到云端（失败时静默保留本地缓存）。 */
export async function pushShelfEntryIfAuthenticated(entry: LocalShelfEntry, authenticated?: boolean): Promise<void> {
  if (!authenticated) return;
  try {
    await putJson(`/api/user/bookshelf/${entry.bookId}`, toSyncItem(entry));
  } catch {
    // 网络异常时保留本地缓存，待下次同步
  }
}

export async function deleteShelfEntryIfAuthenticated(bookId: string, authenticated?: boolean): Promise<void> {
  if (!authenticated) return;
  try {
    await deleteRequest(`/api/user/bookshelf/${bookId}`);
  } catch {
    // 忽略云端删除错误
  }
}
