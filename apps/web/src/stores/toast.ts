import { create } from 'zustand';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

interface ToastState {
  items: ToastItem[];
  push: (kind: ToastKind, message: string) => void;
  remove: (id: string) => void;
}

export const useToastStore = create<ToastState>(set => ({
  items: [],
  push: (kind, message) => {
    const id = crypto.randomUUID();
    set(state => ({ items: [...state.items, { id, kind, message }] }));
    setTimeout(() => {
      set(state => ({ items: state.items.filter(item => item.id !== id) }));
    }, 4200);
  },
  remove: id => set(state => ({ items: state.items.filter(item => item.id !== id) }))
}));

export const toast = {
  success: (message: string) => useToastStore.getState().push('success', message),
  error: (message: string) => useToastStore.getState().push('error', message),
  info: (message: string) => useToastStore.getState().push('info', message)
};
