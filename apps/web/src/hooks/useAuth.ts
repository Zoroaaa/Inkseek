import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';

export interface AuthUser {
  id: string;
  email: string;
  role: string;
  displayName?: string | null;
}

export interface AuthStatus {
  setupRequired: boolean;
  allowRegistration: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

export function useAuthStatus() {
  return useQuery({
    queryKey: ['auth', 'status'],
    queryFn: () => api<AuthStatus>('/api/auth/status'),
    staleTime: 20_000
  });
}
