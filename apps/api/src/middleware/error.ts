import type { ErrorHandler, NotFoundHandler } from 'hono';
import { AppError, ERROR_CODES } from '@inkseek/shared';
import type { AppEnv } from '../types';

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId') || crypto.randomUUID();
  if (err instanceof AppError) {
    return c.json(
      {
        success: false,
        error: { code: err.code, message: err.message, requestId, timestamp: Date.now() }
      },
      err.httpStatus as 400
    );
  }
  console.error('[inkseek] unhandled error', { requestId, path: c.req.path, error: err instanceof Error ? err.message : String(err) });
  return c.json(
    {
      success: false,
      error: {
        code: ERROR_CODES.INTERNAL_ERROR.code,
        message: ERROR_CODES.INTERNAL_ERROR.name,
        requestId,
        timestamp: Date.now()
      }
    },
    500
  );
};

export const notFoundHandler: NotFoundHandler<AppEnv> = c => {
  return c.json(
    {
      success: false,
      error: { code: 'NOT_FOUND', message: '接口不存在', requestId: c.get('requestId') || '', timestamp: Date.now() }
    },
    404
  );
};
