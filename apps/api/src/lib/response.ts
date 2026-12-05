import type { Context } from 'hono';

export function ok<T>(c: Context, data: T, status: 200 | 201 = 200) {
  return c.json({ success: true, data }, status);
}

export function paginated<T>(
  c: Context,
  data: T,
  pagination: { page: number; pageSize: number; total: number }
) {
  return c.json({ success: true, data, pagination: { ...pagination, hasMore: pagination.page * pagination.pageSize < pagination.total } });
}
