import type { BrowserWorker } from '@cloudflare/puppeteer';

export interface Env {
  DB: D1Database;
  MEDIA_PRIVATE: R2Bucket;
  MEDIA_PUBLIC: R2Bucket;
  JOBS: Queue<JobMessage>;
  AI: Ai;
  BROWSER?: BrowserWorker;
  ASSETS: Fetcher;
  SETUP_TOKEN?: string;
  CREDENTIALS_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  NVIDIA_API_KEY?: string;
  SITE_URL: string;
  SITE_NAME: string;
  ENVIRONMENT: string;
  PRIVATE_BUCKET_NAME?: string;
  PUBLIC_BUCKET_NAME?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  role: string;
  displayName?: string | null;
}

export interface Variables {
  user?: AuthUser;
  authMethod?: 'cookie' | 'bearer';
  requestId: string;
}

export type AppEnv = { Bindings: Env; Variables: Variables };

export type JobType =
  | 'parse'
  | 'enrich'
  | 's3_scan'
  | 'index'
  | 'organize'
  | 'cleanup'
  | 'ai_audit'
  | 'ai_audit_merge'
  | 'storage_cleanup'
  | 'storage_inventory'
  | 'storage_orphan_cleanup'
  | 'data_issue_rerun';

export interface JobMessage {
  jobId: string;
  type: JobType;
  bookId?: string;
  sourceId?: string;
  cursor?: string;
  options?: Record<string, unknown>;
}
