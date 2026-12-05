import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { api, postJson } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { toast } from '../../stores/toast';
import { useAuthStatus } from '../../hooks/useAuth';

export function AdminLoginPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (auth.data?.authenticated) navigate('/admin', { replace: true });
    if (auth.data?.setupRequired) navigate('/admin/setup', { replace: true });
  }, [auth.data, navigate]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      await postJson('/api/auth/login', { email, password });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      toast.success('登录成功');
      navigate('/admin', { replace: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : '登录失败';
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_0.9fr]">
      <div className="relative hidden overflow-hidden bg-ink-950 p-12 text-paper lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-16 top-10 font-display text-[18rem] leading-none text-paper/[0.04]">
          墨
        </div>
        <Link to="/" className="relative flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-paper text-lg font-bold text-ink-950">墨</span>
          <span className="display text-xl font-bold">墨寻 Inkseek</span>
        </Link>
        <div className="relative">
          <p className="eyebrow text-vermilion">Inkseek Studio</p>
          <h1 className="display mt-4 text-4xl font-bold leading-tight">
            书库的秩序，<br />从这里开始。
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-paper/50">
            导入、解析、补全、审核、发布。一本书从文件名到可被搜索，都在后台完成。
          </p>
        </div>
        <p className="relative text-[11px] text-paper/30">Cloudflare Workers · D1 · R2 · Queues</p>
      </div>

      <div className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm animate-fade-up">
          <Link to="/" className="mb-8 inline-flex items-center gap-2 text-xs text-ink-300 hover:text-ink-900">
            <ArrowLeft className="h-3.5 w-3.5" /> 返回站点
          </Link>
          <div className="mb-6 flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-vermilion/10 text-vermilion">
              <LockKeyhole className="h-4 w-4" />
            </span>
            <div>
              <h2 className="display text-xl font-bold text-ink-900">管理员登录</h2>
              <p className="text-[11px] text-ink-300">仅站点管理员可进入后台</p>
            </div>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <Field label="邮箱">
              <Input
                type="email"
                autoComplete="username"
                value={email}
                onChange={event => setEmail(event.target.value)}
                placeholder="admin@example.com"
                required
              />
            </Field>
            <Field label="密码">
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                placeholder="至少 6 位"
                required
              />
            </Field>
            {error ? <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-700">{error}</p> : null}
            <Button type="submit" className="w-full" loading={loading}>
              登录后台
            </Button>
          </form>

          <p className="mt-6 text-center text-[11px] text-ink-300">
            首次使用？<Link to="/admin/setup" className="text-vermilion hover:underline">完成站点初始化</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
