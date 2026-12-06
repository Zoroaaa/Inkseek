import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { BookshelfBookItem } from '@inkseek/shared';

export type ReaderTheme = 'paper' | 'light' | 'sepia' | 'dark';
export type ReaderFont = 'serif' | 'sans';
export type ReaderWidth = 'narrow' | 'medium' | 'wide';

export interface LocalShelfEntry {
  bookId: string;
  title?: string;
  authorName?: string | null;
  coverUrl?: string;
  chapterCount?: number;
  isFavorite: boolean;
  lastChapter: number | null;
  chapterTitle?: string;
  scrollRatio: number;
  lastReadAt: number | null;
  updatedAt: number;
}

interface BookSnapshot {
  bookId: string;
  title?: string;
  authorName?: string | null;
  coverUrl?: string;
  chapterCount?: number;
}

interface ReaderState {
  fontSize: number;
  lineHeight: number;
  theme: ReaderTheme;
  fontFamily: ReaderFont;
  contentWidth: ReaderWidth;
  progress: Record<string, number>;
  shelf: Record<string, LocalShelfEntry>;
  searchHistory: string[];
  setFontSize: (value: number) => void;
  setLineHeight: (value: number) => void;
  setTheme: (value: ReaderTheme) => void;
  setFontFamily: (value: ReaderFont) => void;
  setContentWidth: (value: ReaderWidth) => void;
  saveProgress: (bookId: string, chapter: number) => void;
  saveReadingState: (
    snapshot: BookSnapshot & { chapter: number; chapterTitle?: string; scrollRatio?: number }
  ) => LocalShelfEntry;
  toggleFavorite: (snapshot: BookSnapshot) => LocalShelfEntry;
  removeFromShelf: (bookId: string) => void;
  mergeServerShelf: (items: BookshelfBookItem[]) => void;
  addSearchHistory: (keyword: string) => void;
  removeSearchHistory: (keyword: string) => void;
  clearSearchHistory: () => void;
}

export const useReaderStore = create<ReaderState>()(
  persist(
    (set, get) => ({
      fontSize: 19,
      lineHeight: 1.95,
      theme: 'paper',
      fontFamily: 'serif',
      contentWidth: 'medium',
      progress: {},
      shelf: {},
      searchHistory: [],
      setFontSize: value => set({ fontSize: Math.min(28, Math.max(15, value)) }),
      setLineHeight: value => set({ lineHeight: Math.min(2.4, Math.max(1.5, value)) }),
      setTheme: value => set({ theme: value }),
      setFontFamily: value => set({ fontFamily: value }),
      setContentWidth: value => set({ contentWidth: value }),
      saveProgress: (bookId, chapter) =>
        set(state => ({ progress: { ...state.progress, [bookId]: chapter } })),
      saveReadingState: snapshot => {
        const now = Date.now();
        const existing = get().shelf[snapshot.bookId];
        const nextEntry: LocalShelfEntry = {
          bookId: snapshot.bookId,
          title: snapshot.title ?? existing?.title,
          authorName: snapshot.authorName !== undefined ? snapshot.authorName : existing?.authorName,
          coverUrl: snapshot.coverUrl ?? existing?.coverUrl,
          chapterCount: snapshot.chapterCount ?? existing?.chapterCount,
          isFavorite: existing?.isFavorite ?? false,
          lastChapter: snapshot.chapter,
          chapterTitle: snapshot.chapterTitle ?? existing?.chapterTitle,
          scrollRatio:
            snapshot.scrollRatio !== undefined
              ? Math.min(1, Math.max(0, snapshot.scrollRatio))
              : existing?.lastChapter === snapshot.chapter
                ? existing.scrollRatio
                : 0,
          lastReadAt: now,
          updatedAt: now
        };
        set(state => ({
          progress: { ...state.progress, [snapshot.bookId]: snapshot.chapter },
          shelf: { ...state.shelf, [snapshot.bookId]: nextEntry }
        }));
        return nextEntry;
      },
      toggleFavorite: snapshot => {
        const now = Date.now();
        const existing = get().shelf[snapshot.bookId];
        const nextEntry: LocalShelfEntry = {
          bookId: snapshot.bookId,
          title: snapshot.title ?? existing?.title,
          authorName: snapshot.authorName !== undefined ? snapshot.authorName : existing?.authorName,
          coverUrl: snapshot.coverUrl ?? existing?.coverUrl,
          chapterCount: snapshot.chapterCount ?? existing?.chapterCount,
          isFavorite: !(existing?.isFavorite ?? false),
          lastChapter: existing?.lastChapter ?? get().progress[snapshot.bookId] ?? null,
          chapterTitle: existing?.chapterTitle,
          scrollRatio: existing?.scrollRatio ?? 0,
          lastReadAt: existing?.lastReadAt ?? null,
          updatedAt: now
        };
        set(state => ({
          shelf: { ...state.shelf, [snapshot.bookId]: nextEntry }
        }));
        return nextEntry;
      },
      removeFromShelf: bookId =>
        set(state => {
          const nextShelf = { ...state.shelf };
          const nextProgress = { ...state.progress };
          delete nextShelf[bookId];
          delete nextProgress[bookId];
          return { shelf: nextShelf, progress: nextProgress };
        }),
      mergeServerShelf: items =>
        set(state => {
          const nextShelf = { ...state.shelf };
          const nextProgress = { ...state.progress };
          for (const item of items) {
            const local = nextShelf[item.bookId];
            const useRemoteMeta = !local || item.updatedAt >= local.updatedAt;
            const useRemoteRead = !local || (item.lastReadAt ?? 0) >= (local.lastReadAt ?? 0);
            const merged: LocalShelfEntry = {
              bookId: item.bookId,
              title: item.book?.title ?? local?.title,
              authorName: item.book ? item.book.authorName : local?.authorName,
              coverUrl: item.book?.coverUrl ?? local?.coverUrl,
              chapterCount: item.book?.chapterCount ?? local?.chapterCount,
              isFavorite: useRemoteMeta ? item.isFavorite : local.isFavorite,
              lastChapter: useRemoteRead ? item.lastChapter : local.lastChapter,
              chapterTitle: local?.chapterTitle,
              scrollRatio: useRemoteRead ? item.scrollRatio : local.scrollRatio,
              lastReadAt: useRemoteRead ? item.lastReadAt : local.lastReadAt,
              updatedAt: Math.max(item.updatedAt, local?.updatedAt ?? 0)
            };
            nextShelf[item.bookId] = merged;
            if (merged.lastChapter !== null) nextProgress[item.bookId] = merged.lastChapter;
          }
          return { shelf: nextShelf, progress: nextProgress };
        }),
      addSearchHistory: keyword => {
        const trimmed = keyword.trim();
        if (!trimmed) return;
        set(state => ({
          searchHistory: [trimmed, ...state.searchHistory.filter(item => item !== trimmed)].slice(0, 10)
        }));
      },
      removeSearchHistory: keyword =>
        set(state => ({
          searchHistory: state.searchHistory.filter(item => item !== keyword)
        })),
      clearSearchHistory: () => set({ searchHistory: [] })
    }),
    { name: 'inkseek-reader' }
  )
);
