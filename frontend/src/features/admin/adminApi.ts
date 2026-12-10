/** Số liệu trang Quản trị (chỉ chủ web). Server trả số đã gộp; thiếu dữ liệu là null, không phải 0. */
import { UnauthorizedError } from '../../shared/api/api';

export type AdminRange = '24h' | '7d' | '30d' | '90d';
export type AdminService = 'xai' | 'openai' | 'anthropic';
export type OutcomeKey = 'complete' | 'stopped' | 'error' | 'timeout' | 'other';

export interface AdminBucket {
  start: number;
  label: string;
  full: string;
  cost: Record<AdminService, number>;
  calls: number;
  empty: boolean;
}

export interface AdminModel {
  key: string;
  label: string;
  service: string;
  slug: string;
  surfaces: string[];
  calls: number;
  side_calls: number;
  turns: number;
  success_rate: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  first_p50_ms: number | null;
  first_p95_ms: number | null;
  input_tokens: number | null;
  cached_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  missing_usage_calls: number;
  cache_unknown_calls: number;
  cost_usd: number | null;
  unpriced_calls: number;
}

export interface AdminOverview {
  chat?: AdminChatMetrics;
  range: AdminRange;
  timezone: string;
  generated_at: number;
  data_since: number | null;
  buckets: AdminBucket[];
  bucket_unit: 'hour' | 'day';
  covered_buckets: number;
  calls: number;
  turns: number;
  success_rate: number | null;
  outcomes: { key: OutcomeKey; count: number }[];
  latency: { p50_ms: number | null; p95_ms: number | null; first_p50_ms: number | null; first_p95_ms: number | null };
  cost: {
    total_usd: number | null;
    /** null cho cả khối khi không có giá nào; null cho một dịch vụ có lượt gọi mà chưa tính được giá. */
    by_service: Record<AdminService, number | null> | null;
    rates: 'ok' | 'missing' | 'invalid';
    unpriced_models: string[];
    cache_unknown_models: string[];
    previous_total_usd: number | null;
    not_counted: string[];
    /** Model tính giá từ số tiền nhà cung cấp tự báo (Grok qua xAI), không từ tệp giá. */
    reported_models?: string[];
  };
  previous_calls: number | null;
  models: AdminModel[];
  searches: number;
  accounts: number | null;
  dropped_events: number;
}

export interface AdminChatMetrics {
  configs: { model: string; slug: string | null; label: string; effort: string; turns: number; complete: number;
    total_samples: number; first_samples: number; p50_ms: number | null; p95_ms: number | null;
    first_p50_ms: number | null; first_p95_ms: number | null }[];
  legacy_turns: number;
  summary: { attempts: number; complete: number; source_changed: number; errors: number; cancelled: number;
    sdk_calls: number; usage_calls: number; latency_samples: number; p50_ms: number | null; p95_ms: number | null };
  tools: { results: number; errors: number; web_errors: number; code_runs?: number; code_errors?: number };
  context_overflows: number;
  recovery: { checks: number; complete: number; partial: number; pending: number; missing: number };
}

/** 404: tài khoản không phải chủ web (server cố ý không nói rõ hơn). */
export class AdminForbiddenError extends Error {}

export async function getAdminOverview(range: AdminRange, signal?: AbortSignal): Promise<AdminOverview> {
  const response = await fetch(`/api/admin/overview?range=${range}`, { cache: 'no-store', signal });
  if (response.status === 401) throw new UnauthorizedError();
  if (response.status === 404) throw new AdminForbiddenError('Không tìm thấy trang này.');
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    throw new Error(typeof value.detail === 'string' ? value.detail : 'Chưa tải được số liệu. Thử lại nhé.');
  }
  return response.json() as Promise<AdminOverview>;
}

/** Mức dùng theo tài khoản (bước 2 của pool hằng tuần, 10/12/2026): chỉ phần trăm, hạng và lượt đặt lại. */
export interface AdminUsageAccount {
  owner: string;
  provider: string;
  name: string;
  tier: 'basic' | 'plus';
  unlimited: boolean;
  used_percent: number;
  session_percent: number;
  resets_at: number | null;
  open_resets: number;
}

/** Hạn mức tuần thật của gói Grok (dùng chung với bot Discord), đọc bằng token xAI của Peto; null khi không chạy xAI. */
export interface AdminGrokPool {
  percent: number | null;
  started_at: number | null;
  resets_at: number | null;
  products: { name: string; percent: number }[];
  fetched_at: number | null;
  error: string | null;
  guard_percent: number;
}

export interface AdminUsage {
  grok_pool?: AdminGrokPool | null;
  accounts: AdminUsageAccount[];
  global: { used_percent: number; limited: boolean; frees_at: number | null };
  enforced: boolean;
  tiers: { key: 'basic' | 'plus'; label: string; weekly_usd: number }[];
}

async function adminJson<T>(response: Response, fallback: string): Promise<T> {
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    // Người không phải chủ web nhận 404 "Not Found" chung; 404 có lời tiếng Việt là tài khoản không tồn tại.
    if (response.status === 404 && value.detail === 'Not Found') throw new AdminForbiddenError('Không tìm thấy trang này.');
    throw new Error(typeof value.detail === 'string' ? value.detail : fallback);
  }
  return response.json() as Promise<T>;
}

export async function getAdminUsage(signal?: AbortSignal): Promise<AdminUsage> {
  return adminJson<AdminUsage>(await fetch('/api/admin/usage/accounts', { cache: 'no-store', signal }), 'Chưa tải được mức dùng.');
}

export async function setAdminUsageTier(owner: string, tier: 'basic' | 'plus'): Promise<void> {
  await adminJson(await fetch('/api/admin/usage/tier', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ owner, tier }),
  }), 'Chưa đổi được hạng.');
}

export async function grantAdminUsageReset(owner: string, days = 7): Promise<void> {
  await adminJson(await fetch('/api/admin/usage/resets', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ owner, days }),
  }), 'Chưa tặng được lượt đặt lại.');
}
