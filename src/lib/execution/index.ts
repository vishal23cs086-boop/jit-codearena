// ==============================================================================
// Code Arena - Execution Provider Factory, Guards & Public Facade
// ==============================================================================

import { SelfHostedJudge0Provider } from './providers/judge0';
import { LegacyRunnerProvider } from './providers/legacy-runner';
import type {
  BatchExecutionResponse,
  ExecuteBatchRequest,
  ExecuteCodeRequest,
  ExecutionCaseResult,
  ExecutionHealthReport,
  ExecutionProvider,
  ExecutionProviderId,
  SupportedLanguage,
} from './types';

export * from './types';
export { normalizeMemoryLimitKb } from './languages';

export const MAX_SOURCE_CODE_BYTES = 64 * 1024; // 64 KB
export const MAX_STDIN_BYTES = 256 * 1024; // 256 KB

const judge0Provider = new SelfHostedJudge0Provider();
const legacyProvider = new LegacyRunnerProvider();

class DisabledExecutionProvider implements ExecutionProvider {
  readonly id = 'disabled' as const;

  isConfigured(): boolean {
    return false;
  }

  async getSupportedLanguages(): Promise<SupportedLanguage[]> {
    return [];
  }

  async executeCode(): Promise<ExecutionCaseResult> {
    return {
      status: 'CONFIGURATION_ERROR',
      stdout: null,
      stderr: 'Code execution provider is disabled or not yet configured.',
      compileOutput: null,
      timeMs: 0,
      memoryKb: null,
    };
  }

  async executeSampleTests(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    return {
      provider: this.id,
      pending: false,
      tokens: [],
      error: 'Code execution provider is disabled or not yet configured.',
      results: req.cases.map((c) => ({
        caseId: c.id,
        isHidden: c.isHidden,
        status: 'CONFIGURATION_ERROR',
        stdout: null,
        stderr: 'Code execution provider is disabled or not yet configured.',
        compileOutput: null,
        timeMs: 0,
        memoryKb: null,
      })),
    };
  }

  async submitAssessment(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    return this.executeSampleTests(req);
  }

  async getExecutionStatus(tokens: string[]): Promise<BatchExecutionResponse> {
    return {
      provider: this.id,
      pending: false,
      tokens,
      results: [],
      error: 'Code execution provider is disabled or not yet configured.',
    };
  }

  async getSubmissionResult(): Promise<ExecutionCaseResult> {
    return this.executeCode();
  }

  async checkHealth(): Promise<ExecutionHealthReport> {
    return {
      ok: false,
      provider: this.id,
      configured: false,
      reachable: false,
      latencyMs: null,
      languageCount: 0,
      error: 'CODE_EXECUTION_PROVIDER is disabled or no execution provider is configured.',
    };
  }
}

const disabledProvider = new DisabledExecutionProvider();

function cleanEnv(v?: string): string {
  return (v || '').trim().replace(/^["']|["']$/g, '').toLowerCase();
}

export function resolveExecutionProviderId(): ExecutionProviderId {
  const configured = cleanEnv(process.env.CODE_EXECUTION_PROVIDER);

  if (configured === 'disabled' || configured === 'none' || configured === 'off') {
    return 'disabled';
  }
  if (configured === 'self_hosted_judge0' || configured === 'judge0') {
    return 'self_hosted_judge0';
  }
  if (configured === 'legacy_runner' || configured === 'runner') {
    return 'legacy_runner';
  }

  // Default behavior when CODE_EXECUTION_PROVIDER is unset:
  // Preserve existing RUNNER_URL / RUNNER_TOKEN deployments; keep self-hosted
  // Judge0 disabled unless explicitly selected via CODE_EXECUTION_PROVIDER.
  if (legacyProvider.isConfigured()) {
    return 'legacy_runner';
  }
  return 'disabled';
}

export function getExecutionProvider(): ExecutionProvider {
  const providerId = resolveExecutionProviderId();
  if (providerId === 'self_hosted_judge0') return judge0Provider;
  if (providerId === 'legacy_runner') return legacyProvider;
  return disabledProvider;
}

export async function getSupportedLanguages(options?: { forceRefresh?: boolean }): Promise<SupportedLanguage[]> {
  return getExecutionProvider().getSupportedLanguages(options);
}

export async function executeCode(req: ExecuteCodeRequest): Promise<ExecutionCaseResult> {
  return getExecutionProvider().executeCode(req);
}

export async function executeSampleTests(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
  return getExecutionProvider().executeSampleTests(req);
}

export async function submitAssessment(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
  return getExecutionProvider().submitAssessment(req);
}

export async function getExecutionStatus(tokens: string[]): Promise<BatchExecutionResponse> {
  return getExecutionProvider().getExecutionStatus(tokens);
}

export async function getSubmissionResult(token: string): Promise<ExecutionCaseResult> {
  return getExecutionProvider().getSubmissionResult(token);
}

export async function checkExecutionHealth(): Promise<ExecutionHealthReport> {
  return getExecutionProvider().checkHealth();
}

export async function resolveRequestedLanguage(
  requestedLanguageId?: unknown,
  requestedLanguageKey?: unknown
): Promise<
  | { ok: true; language: SupportedLanguage; providerId: ExecutionProviderId }
  | { ok: false; reason: 'unavailable' | 'invalid'; error: string; providerId: ExecutionProviderId }
> {
  const provider = getExecutionProvider();
  if (!provider.isConfigured()) {
    return {
      ok: false,
      reason: 'unavailable',
      providerId: provider.id,
      error: 'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.',
    };
  }

  let languages: SupportedLanguage[];
  try {
    languages = await provider.getSupportedLanguages();
  } catch {
    return {
      ok: false,
      reason: 'unavailable',
      providerId: provider.id,
      error: 'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.',
    };
  }

  if (!languages.length) {
    return {
      ok: false,
      reason: 'unavailable',
      providerId: provider.id,
      error: 'No programming languages are currently available from the execution service.',
    };
  }

  if (requestedLanguageId !== undefined && requestedLanguageId !== null && requestedLanguageId !== '') {
    const parsedId = Number(requestedLanguageId);
    const match = Number.isInteger(parsedId) ? languages.find((l) => l.id === parsedId) : undefined;
    if (!match) {
      return {
        ok: false,
        reason: 'invalid',
        providerId: provider.id,
        error: `Requested programming language (ID: ${String(requestedLanguageId)}) is not supported or not verified.`,
      };
    }
    return { ok: true, language: match, providerId: provider.id };
  }

  if (typeof requestedLanguageKey === 'string' && requestedLanguageKey.trim()) {
    const key = requestedLanguageKey.trim().toLowerCase();
    const match = languages.find((l) => l.key.toLowerCase() === key);
    if (!match) {
      return {
        ok: false,
        reason: 'invalid',
        providerId: provider.id,
        error: `Requested programming language (${requestedLanguageKey}) is not supported.`,
      };
    }
    return { ok: true, language: match, providerId: provider.id };
  }

  // Backward-compatible default when legacy clients omit languageId: prefer Python if installed
  const defaultLang = languages.find((l) => l.key === 'python') || languages[0];
  return { ok: true, language: defaultLang, providerId: provider.id };
}

// ------------------------------------------------------------------------------
// Per-Instance Rate Limiting & Duplicate Submission Guard
// ------------------------------------------------------------------------------

const rateLimitWindows = new Map<string, { count: number; resetAt: number }>();
const activeSubmissionLocks = new Map<string, number>();

export function checkExecutionRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = rateLimitWindows.get(bucketKey);

  if (!entry || now >= entry.resetAt) {
    rateLimitWindows.set(bucketKey, { count: 1, resetAt: now + windowMs });
    // Opportunistic cleanup of expired buckets
    if (rateLimitWindows.size > 2000) {
      for (const [k, v] of rateLimitWindows.entries()) {
        if (now >= v.resetAt) rateLimitWindows.delete(k);
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  if (entry.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function acquireSubmissionLock(lockKey: string, ttlMs = 30000): boolean {
  const now = Date.now();
  const existingExpiry = activeSubmissionLocks.get(lockKey);
  if (existingExpiry && now < existingExpiry) {
    return false;
  }
  activeSubmissionLocks.set(lockKey, now + ttlMs);
  return true;
}

export function releaseSubmissionLock(lockKey: string): void {
  activeSubmissionLocks.delete(lockKey);
}
