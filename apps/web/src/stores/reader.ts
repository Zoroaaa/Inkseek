import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface ReaderState {
  fontSize: number;
  lineHeight: number;
  theme: 'paper' | 'light' | 'sepia' | 'dark';
  progress: Record<string, number>;
  setFontSize: (value: number) => void;
  setLineHeight: (value: number) => void;
  setTheme: (value: 'paper' | 'light' | 'sepia' | 'dark') => void;
  saveProgress: (bookId: string, chapter: number) => void;
}

export const useReaderStore = create<ReaderState>()(
  persist(
    set => ({
      fontSize: 19,
      lineHeight: 1.95,
      theme: 'paper',
      progress: {},
      setFontSize: value => set({ fontSize: Math.min(28, Math.max(15, value)) }),
      setLineHeight: value => set({ lineHeight: Math.min(2.4, Math.max(1.5, value)) }),
      setTheme: value => set({ theme: value }),
      saveProgress: (bookId, chapter) =>
        set(state => ({ progress: { ...state.progress, [bookId]: chapter } }))
    }),
    { name: 'inkseek-reader' }
  )
);
