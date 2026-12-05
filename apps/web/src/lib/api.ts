export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(path, { ...init, headers, credentials: 'include' });
  const payload = (await response.json().catch(() => null)) as
    | { success: boolean; data?: T; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || payload.success === false) {
    throw new ApiError(
      payload?.error?.message || `请求失败（${response.status}）`,
      payload?.error?.code || 'HTTP_ERROR',
      response.status
    );
  }
  return payload.data as T;
}

export function postJson<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function patchJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
}

export function putJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
}

export function deleteRequest<T>(path: string): Promise<T> {
  return api<T>(path, { method: 'DELETE' });
}

export function uploadFile<T>(
  path: string,
  file: File,
  extra?: Record<string, string>,
  onProgress?: (fraction: number) => void
): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  if (extra) for (const [key, value] of Object.entries(extra)) form.append(key, value);

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.withCredentials = true;
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onload = () => {
      let payload: { success?: boolean; data?: T; error?: { code?: string; message?: string } } | null = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && payload?.success !== false) {
        onProgress?.(1);
        resolve(payload?.data as T);
        return;
      }
      reject(
        new ApiError(
          payload?.error?.message || `请求失败（${xhr.status}）`,
          payload?.error?.code || 'HTTP_ERROR',
          xhr.status
        )
      );
    };
    xhr.onerror = () => reject(new ApiError('网络错误，上传失败', 'NETWORK_ERROR', 0));
    xhr.onabort = () => reject(new ApiError('上传已取消', 'ABORTED', 0));
    xhr.send(form);
  });
}
