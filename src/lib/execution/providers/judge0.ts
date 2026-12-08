// ==============================================================================
// Code Arena - Self-Hosted Judge0 CE / Extra CE Execution Provider
// ==============================================================================
// Supports:
//   - Protected Cloudflare Tunnel endpoints (CF-Access-Client-Id / Secret)
//   - Judge0 X-Auth-Token authentication
//   - Base64 encoding for safe binary/Unicode stdio & compiler messages
//   - Batch submission + bounded asynchronous polling for Vercel serverless
//   - Verified language discovery from GET /languages (no hardcoded IDs)
//   - Zero fallback to paid third-party Judge0 APIs

import { mapJudge0Language, normalizeMemoryLimitKb, sortSupportedLanguages, type RawJudge0Language } from '../languages';
import type {
  BatchExecutionResponse,
  ExecuteBatchRequest,
  ExecuteCodeRequest,
  ExecutionCaseResult,
  ExecutionHealthReport,
  ExecutionProvider,
  NormalizedExecutionStatus,
  SupportedLanguage,
} from '../types';

interface Judge0SubmissionPayload {
  source_code: string;
  language_id: number;
  stdin: string;
  cpu_time_limit: number;
  wall_time_limit: number;
  memory_limit: number;
  enable_network: boolean;
}

interface Judge0WireSubmission {
  token?: string;
  stdout?: string | null;
  stderr?: string | null;
  compile_output?: string | null;
  message?: string | null;
  time?: string | null;
  memory?: number | null;
  status?: {
    id?: number;
    description?: string;
  };
}

function cleanEnv(value?: string): string {
  return (value || '').trim().replace(/^["']|["']$/g, '');
}

function encodeBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function decodeBase64(b64?: string | null): string | null {
  if (!b64) return null;
  try {
    return Buffer.from(b64, 'base64').toString('utf8');
  } catch {
    return b64;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDisallowedPaidEndpoint(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes('rapidapi.com') || lower === 'https://ce.judge0.com' || lower === 'https://extra-ce.judge0.com';
}

export function mapJudge0Status(
  statusId: number | undefined,
  rawDesc: string | undefined,
  memoryKb: number | null,
  memoryLimitKb: number,
  messageText?: string | null
): NormalizedExecutionStatus {
  if (statusId === 1) return 'IN_QUEUE';
  if (statusId === 2) return 'PROCESSING';
  if (statusId === 3) {
    if (memoryKb !== null && memoryKb > memoryLimitKb) return 'MEMORY_LIMIT';
    return 'SUCCESS';
  }
  if (statusId === 4) return 'WRONG_ANSWER';
  if (statusId === 5) return 'TIME_LIMIT';
  if (statusId === 6) return 'COMPILATION_ERROR';
  if (statusId === 8) return 'OUTPUT_LIMIT';
  if (statusId !== undefined && statusId >= 7 && statusId <= 12) {
    if (memoryKb !== null && memoryKb > memoryLimitKb) return 'MEMORY_LIMIT';
    if (messageText && /memory|oom|killed/i.test(messageText) && statusId === 12) {
      return 'MEMORY_LIMIT';
    }
    return 'RUNTIME_ERROR';
  }
  if (statusId === 14) return 'RUNTIME_ERROR';
  if (statusId === 13) return 'EXECUTION_UNAVAILABLE';

  const upper = (rawDesc || '').toUpperCase();
  if (upper.includes('TIME')) return 'TIME_LIMIT';
  if (upper.includes('COMPIL')) return 'COMPILATION_ERROR';
  if (upper.includes('MEMORY')) return 'MEMORY_LIMIT';
  return 'RUNTIME_ERROR';
}

export class SelfHostedJudge0Provider implements ExecutionProvider {
  readonly id = 'self_hosted_judge0' as const;

  private languageCache: { expiresAt: number; items: SupportedLanguage[] } | null = null;

  private getConfig() {
    const apiUrl = cleanEnv(process.env.JUDGE0_API_URL).replace(/\/+$/, '');
    const apiKey = cleanEnv(process.env.JUDGE0_API_KEY);
    const cfClientId = cleanEnv(process.env.CLOUDFLARE_CLIENT_ID);
    const cfClientSecret = cleanEnv(process.env.CLOUDFLARE_CLIENT_SECRET);
    const maxPollMs = Math.min(55000, Math.max(3000, Number(process.env.JUDGE0_MAX_POLL_MS) || 25000));
    const pollIntervalMs = Math.min(2000, Math.max(150, Number(process.env.JUDGE0_POLL_INTERVAL_MS) || 350));
    const languageCacheTtlMs = Math.max(10000, Number(process.env.JUDGE0_LANGUAGE_CACHE_TTL_MS) || 300000);

    return {
      apiUrl,
      apiKey,
      cfClientId,
      cfClientSecret,
      maxPollMs,
      pollIntervalMs,
      languageCacheTtlMs,
    };
  }

  isConfigured(): boolean {
    const { apiUrl } = this.getConfig();
    if (!apiUrl) return false;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) return false;
    if (isDisallowedPaidEndpoint(apiUrl)) return false;
    return true;
  }

  private buildHeaders(): Record<string, string> {
    const { apiKey, cfClientId, cfClientSecret } = this.getConfig();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      headers['X-Auth-Token'] = apiKey;
    }
    if (cfClientId && cfClientSecret) {
      headers['CF-Access-Client-Id'] = cfClientId;
      headers['CF-Access-Client-Secret'] = cfClientSecret;
    }
    return headers;
  }

  private async fetchJson<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ ok: boolean; status: number; data?: T; error?: string; isConfigError?: boolean }> {
    const { apiUrl } = this.getConfig();
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: 503,
        isConfigError: true,
        error: 'Self-hosted Judge0 endpoint is not configured.',
      };
    }

    const timeoutMs = init.timeoutMs ?? 15000;
    try {
      const res = await fetch(`${apiUrl}${path}`, {
        ...init,
        headers: {
          ...this.buildHeaders(),
          ...(init.headers as Record<string, string> | undefined),
        },
        // Never follow Cloudflare Access interactive login redirects silently
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          status: 401,
          isConfigError: true,
          error: 'Judge0 tunnel endpoint redirected to authentication (check Cloudflare Access service token configuration).',
        };
      }

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const snippet = await res.text().catch(() => '');
        const isCfHtml = snippet.includes('cloudflareaccess') || snippet.includes('<html');
        return {
          ok: false,
          status: res.status || 502,
          isConfigError: res.status === 401 || res.status === 403 || isCfHtml,
          error: isCfHtml
            ? 'Received HTML challenge instead of Judge0 JSON (check Cloudflare Access / WAF rules).'
            : `Unexpected non-JSON response (${res.status}) from execution service.`,
        };
      }

      const data = (await res.json()) as T;
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          isConfigError: res.status === 401 || res.status === 403,
          data,
          error: `Execution service responded with HTTP ${res.status}.`,
        };
      }

      return { ok: true, status: res.status, data };
    } catch (err: unknown) {
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      return {
        ok: false,
        status: 503,
        error: isTimeout
          ? 'Execution service timed out.'
          : 'Execution service is unreachable.',
      };
    }
  }

  async getSupportedLanguages(options?: { forceRefresh?: boolean }): Promise<SupportedLanguage[]> {
    if (!this.isConfigured()) {
      return [];
    }

    const { languageCacheTtlMs } = this.getConfig();
    if (!options?.forceRefresh && this.languageCache && Date.now() < this.languageCache.expiresAt) {
      return this.languageCache.items;
    }

    const res = await this.fetchJson<RawJudge0Language[]>('/languages', {
      method: 'GET',
      timeoutMs: 10000,
    });

    if (!res.ok || !Array.isArray(res.data)) {
      throw new Error(res.error || 'Failed to retrieve languages from Judge0.');
    }

    const mapped = sortSupportedLanguages(
      res.data
        .filter((lang) => lang && Number.isFinite(Number(lang.id)) && lang.name && !lang.is_archived)
        .map(mapJudge0Language)
    );

    this.languageCache = {
      items: mapped,
      expiresAt: Date.now() + languageCacheTtlMs,
    };

    return mapped;
  }

  private async verifyLanguageId(languageId: number): Promise<boolean> {
    if (!Number.isInteger(languageId) || languageId <= 0) return false;
    const languages = await this.getSupportedLanguages();
    return languages.some((l) => l.id === languageId);
  }

  private toExecutionCaseResult(
    wire: Judge0WireSubmission,
    memoryLimitKb: number,
    meta?: { caseId?: string; isHidden?: boolean }
  ): ExecutionCaseResult {
    const statusId = wire.status?.id;
    const statusDesc = wire.status?.description || 'Unknown';
    const stdout = decodeBase64(wire.stdout);
    const stderr = decodeBase64(wire.stderr);
    const compileOutput = decodeBase64(wire.compile_output);
    const message = decodeBase64(wire.message);

    const timeSec = wire.time ? parseFloat(wire.time) : 0;
    const timeMs = Number.isFinite(timeSec) ? Math.max(0, Math.round(timeSec * 1000)) : 0;
    const memoryKb = typeof wire.memory === 'number' && Number.isFinite(wire.memory) ? wire.memory : null;

    const normalizedStatus = mapJudge0Status(statusId, statusDesc, memoryKb, memoryLimitKb, message);
    const combinedRuntimeErr = stderr || (normalizedStatus === 'TIME_LIMIT' ? 'Time limit exceeded.' : null);

    return {
      caseId: meta?.caseId,
      isHidden: meta?.isHidden,
      status: normalizedStatus,
      judge0StatusId: statusId,
      judge0StatusDescription: statusDesc,
      stdout,
      stderr: combinedRuntimeErr,
      compileOutput,
      timeMs,
      memoryKb,
      token: wire.token,
    };
  }

  private buildSubmissionPayload(
    sourceCode: string,
    languageId: number,
    stdin: string,
    timeLimitMs: number,
    memoryLimitKb: number
  ): Judge0SubmissionPayload {
    const cpuTimeLimit = Math.min(15, Math.max(0.5, Number((timeLimitMs / 1000).toFixed(2))));
    const wallTimeLimit = Math.min(20, Math.max(3, Math.ceil(cpuTimeLimit * 2.5)));
    const memKb = normalizeMemoryLimitKb(memoryLimitKb, 131072);

    return {
      source_code: encodeBase64(sourceCode),
      language_id: languageId,
      stdin: encodeBase64(stdin || ''),
      cpu_time_limit: cpuTimeLimit,
      wall_time_limit: wallTimeLimit,
      memory_limit: memKb,
      enable_network: false,
    };
  }

  private unavailableBatch(
    cases: { id?: string; isHidden?: boolean }[],
    status: 'EXECUTION_UNAVAILABLE' | 'CONFIGURATION_ERROR',
    error: string
  ): BatchExecutionResponse {
    return {
      provider: this.id,
      pending: false,
      tokens: [],
      error,
      results: cases.map((c) => ({
        caseId: c.id,
        isHidden: c.isHidden,
        status,
        stdout: null,
        stderr: error,
        compileOutput: null,
        timeMs: 0,
        memoryKb: null,
      })),
    };
  }

  private async runBatch(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    if (!this.isConfigured()) {
      return this.unavailableBatch(
        req.cases,
        'CONFIGURATION_ERROR',
        'Self-hosted Judge0 service is not configured.'
      );
    }

    let languageValid = false;
    try {
      languageValid = await this.verifyLanguageId(req.languageId);
    } catch (err: unknown) {
      return this.unavailableBatch(
        req.cases,
        'EXECUTION_UNAVAILABLE',
        err instanceof Error ? err.message : 'Unable to verify programming languages with execution service.'
      );
    }

    if (!languageValid) {
      return this.unavailableBatch(
        req.cases,
        'CONFIGURATION_ERROR',
        `Unsupported or unverified language ID (${req.languageId}).`
      );
    }

    const timeLimitMs = Math.min(10000, Math.max(500, req.timeLimitMs || 2000));
    const memoryLimitKb = normalizeMemoryLimitKb(req.memoryLimitKb, 131072);

    const submissions = req.cases.map((c) =>
      this.buildSubmissionPayload(req.sourceCode, req.languageId, c.stdin, timeLimitMs, memoryLimitKb)
    );

    const createRes = await this.fetchJson<Array<{ token?: string; error?: string }>>(
      '/submissions/batch?base64_encoded=true',
      {
        method: 'POST',
        body: JSON.stringify({ submissions }),
        timeoutMs: 12000,
      }
    );

    if (!createRes.ok || !Array.isArray(createRes.data)) {
      return this.unavailableBatch(
        req.cases,
        createRes.isConfigError ? 'CONFIGURATION_ERROR' : 'EXECUTION_UNAVAILABLE',
        createRes.error || 'Code execution service is temporarily unavailable.'
      );
    }

    const tokens = createRes.data.map((item) => item?.token || '').filter(Boolean);
    if (tokens.length !== req.cases.length) {
      return this.unavailableBatch(
        req.cases,
        'EXECUTION_UNAVAILABLE',
        'Execution engine did not return valid submission tokens for all test cases.'
      );
    }

    const { maxPollMs, pollIntervalMs } = this.getConfig();
    const deadline = Date.now() + maxPollMs;
    let delay = pollIntervalMs;
    let latestResults: ExecutionCaseResult[] = [];
    let stillPending = true;

    while (Date.now() < deadline) {
      await sleep(delay);
      const polled = await this.pollTokens(tokens, memoryLimitKb, req.cases);
      if (polled.error) {
        return this.unavailableBatch(req.cases, 'EXECUTION_UNAVAILABLE', polled.error);
      }
      latestResults = polled.results;
      stillPending = polled.pending;
      if (!stillPending) {
        break;
      }
      delay = Math.min(1000, Math.round(delay * 1.25));
    }

    return {
      provider: this.id,
      pending: stillPending,
      tokens,
      results: latestResults,
    };
  }

  private async pollTokens(
    tokens: string[],
    memoryLimitKb = 131072,
    metaCases?: { id?: string; isHidden?: boolean }[]
  ): Promise<{ pending: boolean; results: ExecutionCaseResult[]; error?: string }> {
    const query = encodeURIComponent(tokens.join(','));
    const fields = 'token,stdout,stderr,compile_output,message,status,time,memory';
    const pollRes = await this.fetchJson<{ submissions?: Judge0WireSubmission[] }>(
      `/submissions/batch?tokens=${query}&base64_encoded=true&fields=${fields}`,
      {
        method: 'GET',
        timeoutMs: 10000,
      }
    );

    if (!pollRes.ok || !Array.isArray(pollRes.data?.submissions)) {
      return {
        pending: false,
        results: [],
        error: pollRes.error || 'Failed to poll execution results from Judge0.',
      };
    }

    const byToken = new Map<string, Judge0WireSubmission>();
    for (const sub of pollRes.data.submissions) {
      if (sub.token) byToken.set(sub.token, sub);
    }

    const results: ExecutionCaseResult[] = tokens.map((token, idx) => {
      const wire = byToken.get(token) || pollRes.data!.submissions![idx] || { status: { id: 13, description: 'Internal Error' } };
      return this.toExecutionCaseResult(wire, memoryLimitKb, {
        caseId: metaCases?.[idx]?.id,
        isHidden: metaCases?.[idx]?.isHidden,
      });
    });

    const pending = results.some((r) => r.status === 'IN_QUEUE' || r.status === 'PROCESSING');
    return { pending, results };
  }

  async executeCode(req: ExecuteCodeRequest): Promise<ExecutionCaseResult> {
    const batch = await this.runBatch({
      sourceCode: req.sourceCode,
      languageId: req.languageId,
      cases: [{ stdin: req.stdin || '', isHidden: false }],
      timeLimitMs: req.timeLimitMs,
      memoryLimitKb: req.memoryLimitKb,
    });
    return (
      batch.results[0] || {
        status: 'EXECUTION_UNAVAILABLE',
        stdout: null,
        stderr: batch.error || 'Code execution service is temporarily unavailable.',
        compileOutput: null,
        timeMs: 0,
        memoryKb: null,
      }
    );
  }

  async executeSampleTests(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    // Defense-in-depth: Run Code must never evaluate hidden test cases
    const publicCases = req.cases.filter((c) => !c.isHidden);
    if (publicCases.length === 0) {
      return { provider: this.id, pending: false, tokens: [], results: [] };
    }
    return this.runBatch({ ...req, cases: publicCases });
  }

  async submitAssessment(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    return this.runBatch(req);
  }

  async getExecutionStatus(tokens: string[]): Promise<BatchExecutionResponse> {
    if (!this.isConfigured()) {
      return {
        provider: this.id,
        pending: false,
        tokens,
        results: [],
        error: 'Self-hosted Judge0 service is not configured.',
      };
    }
    if (!tokens.length) {
      return { provider: this.id, pending: false, tokens: [], results: [] };
    }
    const polled = await this.pollTokens(tokens);
    return {
      provider: this.id,
      pending: polled.pending,
      tokens,
      results: polled.results,
      error: polled.error,
    };
  }

  async getSubmissionResult(token: string): Promise<ExecutionCaseResult> {
    if (!this.isConfigured()) {
      return {
        status: 'CONFIGURATION_ERROR',
        stdout: null,
        stderr: 'Self-hosted Judge0 service is not configured.',
        compileOutput: null,
        timeMs: 0,
        memoryKb: null,
      };
    }

    const fields = 'token,stdout,stderr,compile_output,message,status,time,memory';
    const res = await this.fetchJson<Judge0WireSubmission>(
      `/submissions/${encodeURIComponent(token)}?base64_encoded=true&fields=${fields}`,
      { method: 'GET', timeoutMs: 10000 }
    );

    if (!res.ok || !res.data) {
      return {
        status: res.isConfigError ? 'CONFIGURATION_ERROR' : 'EXECUTION_UNAVAILABLE',
        stdout: null,
        stderr: res.error || 'Failed to retrieve submission result.',
        compileOutput: null,
        timeMs: 0,
        memoryKb: null,
        token,
      };
    }

    return this.toExecutionCaseResult(res.data, 131072);
  }

  async checkHealth(): Promise<ExecutionHealthReport> {
    const started = Date.now();
    if (!this.isConfigured()) {
      return {
        ok: false,
        provider: this.id,
        configured: false,
        reachable: false,
        latencyMs: null,
        languageCount: 0,
        error: 'JUDGE0_API_URL is not configured or points to a disallowed external host.',
      };
    }

    const [aboutRes, langRes] = await Promise.all([
      this.fetchJson<Record<string, unknown>>('/about', { method: 'GET', timeoutMs: 8000 }),
      this.getSupportedLanguages({ forceRefresh: true })
        .then((items) => ({ ok: true as const, items }))
        .catch((err: Error) => ({ ok: false as const, error: err.message, items: [] as SupportedLanguage[] })),
    ]);

    const latencyMs = Date.now() - started;
    if (!aboutRes.ok || !langRes.ok) {
      const langError = 'error' in langRes ? langRes.error : undefined;
      return {
        ok: false,
        provider: this.id,
        configured: true,
        reachable: false,
        latencyMs,
        languageCount: langRes.items.length,
        error: aboutRes.error || langError || 'Health check failed.',
      };
    }

    return {
      ok: true,
      provider: this.id,
      configured: true,
      reachable: true,
      latencyMs,
      languageCount: langRes.items.length,
      details: {
        version: aboutRes.data?.version,
        homepage: aboutRes.data?.homepage,
      },
    };
  }
}
