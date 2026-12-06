import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LogIn, UserPlus } from 'lucide-react';
import { postJson } from '../lib/api';
import { useAuthStatus } from '../hooks/useAuth';
import { syncBookshelfWithServer } from '../lib/bookshelf';
import { Button } from '../components/ui/Button';
import { Field, Input } from '../components/ui/Input';
import { toast } from '../stores/toast';
import { cn } from '../lib/cn';

export function LoginPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const initialMode = params.get('mode') === 'register' ? 'register' : 'login';
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [pending, setPending] = useState(false);

  const allowRegistration = auth.data?.allowRegistration ?? true;

  function switchMode(next: 'login' | 'register') {
    setMode(next);
    const nextParams = new URLSearchParams(params);
    if (next === 'register') nextParams.set('mode', 'register');
    else nextParams.delete('mode');
    setParams(nextParams, { replace: true });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      if (mode === 'register') {
        await postJson('/api/auth/register', {
          email: email.trim(),
          password,
          displayName: displayName.trim() || undefined
        });
        toast.success('注册成功，已自动同步本地书架');
      } else {
        await postJson('/api/auth/login', { email: email.trim(), password });
        toast.success('欢迎回来，已同步本地书架');
      }
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      await syncBookshelfWithServer().catch(() => undefined);
      const redirect = params.get('redirect') || '/shelf';
      navigate(redirect, { replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="container-page py-14">
      <div className="mx-auto max-w-md">
        <p className="eyebrow text-center">Account</p>
        <h1 className="display mt-2 text-center text-3xl font-bold text-ink-900">
          {mode === 'register' ? '注册墨寻账号' : '登录墨寻账号'}
        </h1>
        <p className="mt-2 text-center text-xs text-ink-400">
          不登录也能正常搜索、阅读并保存在本地书架；登录后可跨设备云端同步书架与阅读进度。
        </p>

        {allowRegistration ? (
          <div className="mt-6 grid grid-cols-2 rounded-full border border-ink-900/10 bg-white/60 p-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={cn(
                'rounded-full py-2 text-xs font-medium transition',
                mode === 'login' ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:text-ink-900'
              )}
            >
              账号登录
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={cn(
                'rounded-full py-2 text-xs font-medium transition',
                mode === 'register' ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:text-ink-900'
              )}
            >
              免费注册
            </button>
          </div>
        ) : null}

        <form onSubmit={submit} className="card mt-6 space-y-4 p-6">
          {mode === 'register' ? (
            <Field label="昵称（可选）">
              <Input
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
                placeholder="例如：爱看书的墨客"
                maxLength={40}
              />
            </Field>
          ) : null}
          <Field label="邮箱">
            <Input
              type="email"
              required
              value={email}
              onChange={event => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </Field>
          <Field label="密码">
            <Input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="至少 6 位"
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            />
          </Field>
          <Button type="submit" className="w-full" disabled={pending}>
            {mode === 'register' ? <UserPlus className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
            {pending ? '处理中…' : mode === 'register' ? '注册并同步书架' : '登录'}
          </Button>
        </form>

        <div className="mt-4 flex items-center justify-between text-xs text-ink-300">
          <Link to="/shelf" className="hover:text-ink-700">
            先不登录，使用本地书架 →
          </Link>
          <Link to="/admin/login" className="hover:text-ink-700">
            管理员入口
          </Link>
        </div>
      </div>
    </div>
  );
}
