import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Search, Shield, Trash2, UserCheck, UserX } from 'lucide-react';
import { formatDate, type UserSummary } from '@inkseek/shared';
import { api, deleteRequest, patchJson, postJson } from '../../lib/api';
import { useAuthStatus } from '../../hooks/useAuth';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Pagination } from '../../components/ui/Pagination';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';

interface UsersResponse {
  items: UserSummary[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

const PAGE_SIZE = 20;

export function UsersPage() {
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const currentUserId = auth.data?.user?.id;
  const [q, setQ] = useState('');
  const [keyword, setKeyword] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    email: '',
    displayName: '',
    password: '',
    role: 'user' as 'admin' | 'user',
    status: 'active' as 'active' | 'disabled'
  });

  const [resetTarget, setResetTarget] = useState<UserSummary | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const users = useQuery({
    queryKey: ['admin', 'users', keyword, roleFilter, statusFilter, page],
    queryFn: () =>
      api<UsersResponse>(
        `/api/admin/users?${new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
          ...(keyword ? { q: keyword } : {}),
          ...(roleFilter ? { role: roleFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {})
        }).toString()}`
      )
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });

  const createUser = useMutation({
    mutationFn: () =>
      postJson('/api/admin/users', {
        ...createForm,
        displayName: createForm.displayName.trim() || undefined
      }),
    onSuccess: async () => {
      toast.success('用户已创建');
      setCreateOpen(false);
      setCreateForm({ email: '', displayName: '', password: '', role: 'user', status: 'active' });
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '创建失败')
  });

  const updateUser = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      patchJson(`/api/admin/users/${id}`, body),
    onSuccess: async () => {
      toast.success('用户信息已更新');
      setResetTarget(null);
      setNewPassword('');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '更新失败')
  });

  const removeUser = useMutation({
    mutationFn: (id: string) => deleteRequest(`/api/admin/users/${id}`),
    onSuccess: async () => {
      toast.success('用户已删除');
      await refresh();
    },
    onError: error => toast.error(error instanceof Error ? error.message : '删除失败')
  });

  return (
    <div>
      <AdminPageHeader
        title="用户管理"
        description="管理站点的管理员与普通读者账号，支持创建账号、切换角色、禁用/启用与重置密码。"
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> 新增用户
          </Button>
        }
      />

      <AdminPanel>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <form
            onSubmit={event => {
              event.preventDefault();
              setKeyword(q.trim());
              setPage(1);
            }}
            className="flex h-9 items-center gap-2 rounded-full border border-ink-900/10 bg-white/60 px-3"
          >
            <Search className="h-3.5 w-3.5 text-ink-300" />
            <input
              value={q}
              onChange={event => setQ(event.target.value)}
              placeholder="邮箱 / 昵称"
              className="w-44 bg-transparent text-xs outline-none placeholder:text-ink-300"
            />
          </form>
          <select
            className="input input-sm w-28"
            value={roleFilter}
            onChange={event => {
              setRoleFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">全部角色</option>
            <option value="admin">管理员</option>
            <option value="user">普通读者</option>
          </select>
          <select
            className="input input-sm w-28"
            value={statusFilter}
            onChange={event => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">全部状态</option>
            <option value="active">正常</option>
            <option value="disabled">已禁用</option>
          </select>
        </div>

        {users.isLoading ? <LoadingBlock /> : null}
        {users.error ? <ErrorState message="用户列表加载失败" retry={() => users.refetch()} /> : null}
        {users.data && !users.data.items.length ? <EmptyState title="暂无匹配的用户" /> : null}

        {users.data && users.data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th>邮箱</th>
                    <th>昵称</th>
                    <th>角色</th>
                    <th>状态</th>
                    <th>最近登录</th>
                    <th>注册时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {users.data.items.map(user => {
                    const isSelf = user.id === currentUserId;
                    return (
                      <tr key={user.id}>
                        <td className="font-medium text-ink-900">
                          {user.email}
                          {isSelf ? <span className="ml-1.5 text-[10px] text-vermilion">（当前）</span> : null}
                        </td>
                        <td>{user.displayName || '—'}</td>
                        <td>
                          <Badge className={user.role === 'admin' ? 'badge-accent' : ''}>
                            {user.role === 'admin' ? '管理员' : '读者'}
                          </Badge>
                        </td>
                        <td>
                          <Badge className={user.status === 'active' ? 'badge-jade' : 'border-red-200 bg-red-50 text-red-600'}>
                            {user.status === 'active' ? '正常' : '已禁用'}
                          </Badge>
                        </td>
                        <td className="text-xs text-ink-400">
                          {user.lastLoginAt ? formatDate(user.lastLoginAt) : '从未登录'}
                        </td>
                        <td className="text-xs text-ink-400">{formatDate(user.createdAt)}</td>
                        <td>
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() =>
                                updateUser.mutate({
                                  id: user.id,
                                  body: { role: user.role === 'admin' ? 'user' : 'admin' }
                                })
                              }
                              className="btn-icon h-7 w-7 disabled:opacity-30"
                              title={user.role === 'admin' ? '设为普通读者' : '设为管理员'}
                            >
                              <Shield className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() =>
                                updateUser.mutate({
                                  id: user.id,
                                  body: { status: user.status === 'active' ? 'disabled' : 'active' }
                                })
                              }
                              className="btn-icon h-7 w-7 disabled:opacity-30"
                              title={user.status === 'active' ? '禁用账号' : '启用账号'}
                            >
                              {user.status === 'active' ? <UserX className="h-3 w-3" /> : <UserCheck className="h-3 w-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(user);
                                setNewPassword('');
                              }}
                              className="btn-icon h-7 w-7"
                              title="重置密码"
                            >
                              <KeyRound className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => {
                                if (window.confirm(`确定删除用户 ${user.email}？该用户的云端书架与会话会一并删除。`)) {
                                  removeUser.mutate(user.id);
                                }
                              }}
                              className="btn-icon h-7 w-7 text-red-500 disabled:opacity-30"
                              title="删除用户"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              className="mt-5"
              page={page}
              pageSize={PAGE_SIZE}
              total={users.data.total}
              onChange={setPage}
            />
          </>
        ) : null}
      </AdminPanel>

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="新增用户"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button size="sm" onClick={() => createUser.mutate()} disabled={createUser.isPending}>
              创建
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="邮箱">
            <Input
              type="email"
              value={createForm.email}
              onChange={event => setCreateForm(prev => ({ ...prev, email: event.target.value }))}
              placeholder="user@example.com"
            />
          </Field>
          <Field label="昵称（可选）">
            <Input
              value={createForm.displayName}
              onChange={event => setCreateForm(prev => ({ ...prev, displayName: event.target.value }))}
            />
          </Field>
          <Field label="初始密码">
            <Input
              type="password"
              value={createForm.password}
              onChange={event => setCreateForm(prev => ({ ...prev, password: event.target.value }))}
              placeholder="至少 6 位"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="角色">
              <Select
                value={createForm.role}
                onChange={event => setCreateForm(prev => ({ ...prev, role: event.target.value as 'admin' | 'user' }))}
              >
                <option value="user">普通读者</option>
                <option value="admin">管理员</option>
              </Select>
            </Field>
            <Field label="状态">
              <Select
                value={createForm.status}
                onChange={event => setCreateForm(prev => ({ ...prev, status: event.target.value as 'active' | 'disabled' }))}
              >
                <option value="active">正常</option>
                <option value="disabled">禁用</option>
              </Select>
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        onOpenChange={open => !open && setResetTarget(null)}
        title={`重置密码：${resetTarget?.email || ''}`}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setResetTarget(null)}>取消</Button>
            <Button
              size="sm"
              disabled={newPassword.length < 6 || updateUser.isPending}
              onClick={() => resetTarget && updateUser.mutate({ id: resetTarget.id, body: { password: newPassword } })}
            >
              确认重置
            </Button>
          </>
        }
      >
        <Field label="新密码（至少 6 位）">
          <Input
            type="password"
            value={newPassword}
            onChange={event => setNewPassword(event.target.value)}
            placeholder="输入新密码"
          />
        </Field>
      </Modal>
    </div>
  );
}
