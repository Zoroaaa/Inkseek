import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Pagination } from '../../components/ui/Pagination';
import { ErrorState, LoadingBlock } from '../../components/ui/State';

interface AuditRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: string;
  ip: string | null;
  created_at: number;
}

const PAGE_SIZE = 30;

export function AuditPage() {
  const [page, setPage] = useState(1);
  const audit = useQuery({
    queryKey: ['admin', 'audit', page],
    queryFn: () => api<{ items: AuditRow[]; total: number; page: number; pageSize: number }>(`/api/admin/audit?page=${page}&pageSize=${PAGE_SIZE}`)
  });

  return (
    <div>
      <AdminPageHeader title="审计日志" description="登录、导入、编辑、发布与设置变更都会记录。建议定期检查。" />
      <AdminPanel>
        {audit.isLoading ? <LoadingBlock /> : null}
        {audit.error ? <ErrorState message="审计日志加载失败" retry={() => audit.refetch()} /> : null}
        {audit.data && !audit.data.items.length ? <p className="py-10 text-center text-xs text-ink-300">还没有审计记录。</p> : null}
        {audit.data && audit.data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="table-dense">
                <thead>
                  <tr>
                    <th>动作</th>
                    <th>对象</th>
                    <th>详情</th>
                    <th>IP</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.data.items.map(row => (
                    <tr key={row.id}>
                      <td className="whitespace-nowrap font-medium text-ink-900">{row.action}</td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">
                        {row.target_type || '—'}
                        {row.target_id ? ` / ${row.target_id.slice(0, 8)}` : ''}
                      </td>
                      <td className="max-w-[420px] text-[11px] text-ink-500"><span className="line-clamp-1">{row.detail}</span></td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">{row.ip || '—'}</td>
                      <td className="whitespace-nowrap text-[11px] text-ink-300">{new Date(row.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination className="mt-5" page={page} pageSize={PAGE_SIZE} total={audit.data.total} onChange={setPage} />
          </>
        ) : null}
      </AdminPanel>
    </div>
  );
}
