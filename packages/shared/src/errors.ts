/**
 * 全站统一错误码。code 一旦发布不再修改，前端与外部调用方可能按字符串比较。
 */
export interface ErrorInfo {
  code: string;
  httpStatus: number;
  name: string;
}

export const ERROR_CODES = {
  BAD_REQUEST: { code: 'BAD_REQUEST', httpStatus: 400, name: '请求参数错误' },
  VALIDATION_ERROR: { code: 'VALIDATION_ERROR', httpStatus: 400, name: '参数校验失败' },
  UNAUTHORIZED: { code: 'UNAUTHORIZED', httpStatus: 401, name: '请先登录' },
  FORBIDDEN: { code: 'FORBIDDEN', httpStatus: 403, name: '没有权限' },
  NOT_FOUND: { code: 'NOT_FOUND', httpStatus: 404, name: '资源不存在' },
  CONFLICT: { code: 'CONFLICT', httpStatus: 409, name: '资源冲突' },
  DUPLICATE: { code: 'DUPLICATE', httpStatus: 409, name: '文件已存在' },
  RATE_LIMITED: { code: 'RATE_LIMITED', httpStatus: 429, name: '请求过于频繁' },
  INTERNAL_ERROR: { code: 'INTERNAL_ERROR', httpStatus: 500, name: '服务器内部错误' },
  SERVICE_UNAVAILABLE: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503, name: '服务暂不可用' },
  SETUP_REQUIRED: { code: 'SETUP_REQUIRED', httpStatus: 428, name: '需要完成初始化' },
  SETUP_DONE: { code: 'SETUP_DONE', httpStatus: 409, name: '站点已完成初始化' },
  DOWNLOAD_DISABLED: { code: 'DOWNLOAD_DISABLED', httpStatus: 403, name: '下载功能已关闭' },
  AI_UNAVAILABLE: { code: 'AI_UNAVAILABLE', httpStatus: 503, name: 'AI 服务不可用' },
  STORAGE_ERROR: { code: 'STORAGE_ERROR', httpStatus: 502, name: '存储服务错误' },
  PARSE_FAILED: { code: 'PARSE_FAILED', httpStatus: 422, name: '文件解析失败' },
  UNSUPPORTED_FORMAT: { code: 'UNSUPPORTED_FORMAT', httpStatus: 415, name: '不支持的文件格式' }
} as const satisfies Record<string, ErrorInfo>;

export type ErrorCode = keyof typeof ERROR_CODES;

export class AppError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(key: ErrorCode, message?: string) {
    const info = ERROR_CODES[key];
    super(message || info.name);
    this.name = info.code;
    this.code = info.code;
    this.httpStatus = info.httpStatus;
  }
}
