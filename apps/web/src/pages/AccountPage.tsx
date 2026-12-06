import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BookMarked, Cloud, KeyRound, LogOut, ShieldCheck, User } from 'lucide-react';
import { patchJson, postJson } from '../lib/api';
import { useAuthStatus } from '../hooks/useAuth';
import { syncBookshelfWithServer } from '../lib/bookshelf';
import { Button } from '../components/ui/Button';
import { Field, Input } from '../components/ui/Input';
import { LoadingBlock } from '../components/ui/State';
import { Badge } from '../components/ui/Badge';
import { toast } from '../stores/toast';

export function AccountPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const [displayName, setDisplayName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    if (!auth.isLoading && !auth.data?.authenticated) {
      navigate('/login?redirect=/account', { replace: true });
    }
  }, [auth.isLoading, auth.data?.authenticated, navigate]);

  useEffect(() => {
    if (auth.data?.user) {
      setDisplayName(auth.data.user.displayName || '');
    }
  }, [auth.data?.user]);

  if (auth.isLoading) {
    return (
      <div className="container-page py-16">
        <LoadingBlock label="正在读取账号信息" />
      </div>
    );
  }
  if (!auth.data?.user) return null;

  const user = auth.data.user;

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    setSavingProfile(true);
    try {
      await patchJson('/api/auth/profile', { displayName: displayName.trim() || null });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      toast.success('个人资料已更新');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新失败');
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (passwords.newPassword !== passwords.confirmPassword) {
      toast.error('两次输入的新密码不一致');
      return;
    }
    setSavingPassword(true);
    try {
      await postJson('/api/auth/password', {
        currentPassword: passwords.currentPassword,
        newPassword: passwords.newPassword
      });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      toast.success('密码已修改，请重新登录');
      navigate('/login', { replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '密码修改失败');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const merged = await syncBookshelfWithServer();
      toast.success(`书架同步成功，当前共 ${merged.length} 本记录`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '同步失败');
    } finally {
      setSyncing(false);
    }
  }

  async function logout() {
    await postJson('/api/auth/logout').catch(() => undefined);
    await queryClient.invalidateQueries({ queryKey: ['auth'] });
    toast.success('已退出登录（本地书架缓存仍保留）');
    navigate('/', { replace: true });
  }

  return (
    <div className="container-page py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="eyebrow">Account</p>
            <h1 className="display mt-1 text-3xl font-bold text-ink-900">个人中心</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/shelf" className="btn-ghost btn-sm">
              <BookMarked className="h-3.5 w-3.5" /> 我的书架
            </Link>
            {user.role === 'admin' ? (
              <Link to="/admin" className="btn-ink btn-sm">
                <ShieldCheck className="h-3.5 w-3.5" /> 进入后台
              </Link>
            ) : null}
            <Button variant="ghost" size="sm" onClick={logout}>
              <LogOut className="h-3.5 w-3.5" /> 退出登录
            </Button>
          </div>
        </div>

        <div className="card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-900/10 pb-4">
            <div className="flex items-center gap-3">
              <div className="grid h-11 w-11 place-items-center rounded-full bg-ink-900 text-paper">
                <User className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-ink-900">{user.displayName || user.email}</p>
                <p className="text-xs text-ink-400">{user.email}</p>
              </div>
            </div>
            <Badge className={user.role === 'admin' ? 'badge-accent' : 'badge-jade'}>
              {user.role === 'admin' ? '管理员' : '普通读者'}
            </Badge>
          </div>

          <form onSubmit={saveProfile} className="mt-5 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label="昵称">
              <Input
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
                placeholder="设置展示昵称"
                maxLength={40}
              />
            </Field>
            <Button type="submit" disabled={savingProfile}>
              {savingProfile ? '保存中…' : '保存资料'}
            </Button>
          </form>
        </div>

        <div className="card flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="display text-lg font-bold text-ink-900">云端书架同步</h2>
            <p className="mt-1 text-xs text-ink-400">
              将当前浏览器的收藏书籍与阅读进度，与云端账号记录双向合并。
            </p>
          </div>
          <Button variant="ghost" onClick={handleSync} disabled={syncing}>
            <Cloud className="h-4 w-4" /> {syncing ? '同步中…' : '立即同步书架'}
          </Button>
        </div>

        <form onSubmit={changePassword} className="card space-y-4 p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-vermilion" />
            <h2 className="display text-lg font-bold text-ink-900">修改密码</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="当前密码">
              <Input
                type="password"
                required
                minLength={6}
                value={passwords.currentPassword}
                onChange={event => setPasswords(prev => ({ ...prev, currentPassword: event.target.value }))}
              />
            </Field>
            <Field label="新密码">
              <Input
                type="password"
                required
                minLength={6}
                value={passwords.newPassword}
                onChange={event => setPasswords(prev => ({ ...prev, newPassword: event.target.value }))}
              />
            </Field>
            <Field label="确认新密码">
              <Input
                type="password"
                required
                minLength={6}
                value={passwords.confirmPassword}
                onChange={event => setPasswords(prev => ({ ...prev, confirmPassword: event.target.value }))}
              />
            </Field>
          </div>
          <Button type="submit" variant="ink" disabled={savingPassword}>
            {savingPassword ? '提交中…' : '更新密码'}
          </Button>
        </form>
      </div>
    </div>
  );
}
