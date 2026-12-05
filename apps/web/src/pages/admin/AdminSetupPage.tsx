import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { postJson } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { toast } from '../../stores/toast';
import { useAuthStatus } from '../../hooks/useAuth';

export function AdminSetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (auth.data && !auth.data.setupRequired && !auth.data.authenticated) {
      navigate('/admin/login', { replace: true });
    }
    if (auth.data?.authenticated) navigate('/admin', { replace: true });
  }, [auth.data, navigate]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      await postJson('/api/auth/setup', { token, email, password });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      toast.success('初始化完成');
      navigate('/admin', { replace: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : '初始化失败';
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-12">
      <div className="w-full max-w-md animate-fade-up">
        <Link to="/" className="mb-8 inline-flex items-center gap-2 text-xs text-ink-300 hover:text-ink-900">
          <ArrowLeft className="h-3.5 w-3.5" /> 返回站点
        </Link>
        <div className="card p-6 sm:p-8">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-jade/10 text-jade">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <h1 className="display mt-4 text-2xl font-bold text-ink-900">初始化墨寻</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-300">
            创建第一个管理员账号。初始化令牌来自部署时设置的 SETUP_TOKEN。
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="初始化令牌" hint="Worker Secret：SETUP_TOKEN">
              <Input value={token} onChange={event => setToken(event.target.value)} placeholder="输入 SETUP_TOKEN" required />
            </Field>
            <Field label="管理员邮箱">
              <Input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="admin@example.com" required />
            </Field>
            <Field label="管理员密码" hint="至少 6 位，建议使用密码管理器生成">
              <Input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={6} required />
            </Field>
            {error ? <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-700">{error}</p> : null}
            <Button type="submit" className="w-full" loading={loading}>
              创建管理员并进入后台
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
