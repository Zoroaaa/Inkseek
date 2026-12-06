import { Hono } from 'hono';
import { AppError, bookshelfItemSchema, bookshelfSyncSchema } from '@inkseek/shared';
import type { AppEnv } from '../types';
import { authMiddleware } from '../middleware/auth';
import { parseJsonBody } from '../lib/validation';
import { ok } from '../lib/response';
import { getBookRow } from '../repositories/books';
import {
  deleteUserBookshelfItem,
  listUserBookshelf,
  syncUserBookshelf,
  upsertUserBookshelfItem
} from '../repositories/bookshelf';

export const userRoutes = new Hono<AppEnv>();

userRoutes.use('*', authMiddleware);

userRoutes.get('/bookshelf', async c => {
  const user = c.get('user')!;
  return ok(c, await listUserBookshelf(c.env.DB, user.id));
});

userRoutes.put('/bookshelf/sync', async c => {
  const user = c.get('user')!;
  const input = await parseJsonBody(c, bookshelfSyncSchema);
  const merged = await syncUserBookshelf(c.env.DB, user.id, input.items);
  return ok(c, merged);
});

userRoutes.put('/bookshelf/:bookId', async c => {
  const user = c.get('user')!;
  const bookId = c.req.param('bookId');
  if (!bookId) throw new AppError('BAD_REQUEST');
  const book = await getBookRow(c.env.DB, bookId);
  if (!book || book.status !== 'published' || book.merged_into) throw new AppError('NOT_FOUND', '书籍不存在');
  const input = await parseJsonBody(c, bookshelfItemSchema);
  await upsertUserBookshelfItem(c.env.DB, user.id, { ...input, bookId });
  return ok(c, { saved: true });
});

userRoutes.delete('/bookshelf/:bookId', async c => {
  const user = c.get('user')!;
  const bookId = c.req.param('bookId');
  if (!bookId) throw new AppError('BAD_REQUEST');
  await deleteUserBookshelfItem(c.env.DB, user.id, bookId);
  return ok(c, { deleted: true });
});
