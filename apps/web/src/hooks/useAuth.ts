import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';

export interface AuthStatus {
  setupRequired: boolean;
  authenticated: boolean;
  user: { id: string; email: string; role: string } | null;
}

export function useAuthStatus() {
  return useQuery({
    queryKey: ['auth', 'status'],
    queryFn: () => api<AuthStatus>('/api/auth/status'),
    staleTime: 20_000
  });
}
