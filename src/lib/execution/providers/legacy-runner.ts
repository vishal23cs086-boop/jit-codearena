// ==============================================================================
// Code Arena - Legacy Runner Adapter (Preserved Until Judge0 is Verified)
// ==============================================================================
// Wraps the existing RUNNER_URL / RUNNER_TOKEN Python-only runner service so
// current production assessments remain unaffected until the self-hosted Judge0
// provider is explicitly enabled and verified.

import { normalizeMemoryLimitKb } from '../languages';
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

interface LegacyRunnerCaseResult {
  status: 'SUCCESS' | 'RUNTIME_ERROR' | 'TIME_LIMIT' | 'MEMORY_LIMIT' | 'OUTPUT_LIMIT' | 'COMPILATION_ERROR' | 'INTERNAL_ERROR';
  stdout: string;
  stderr: string;
  timeMs: number;
  memoryKb: number | null;
}

const LEGACY_PYTHON_LANGUAGE: SupportedLanguage = {
  id: 71,
  key: 'python',
  name: 'Python (Legacy Runner)',
  version: '3.x',
  monacoLanguage: 'python',
  isCompiled: false,
  starterCode: `import sys\n\ndef solve():\n    data = sys.stdin.read()\n    # Write your solution here\n    pass\n\nif __name__ == "__main__":\n    solve()\n`,
};

function cleanEnv(v?: string): string {
  return (v || '').trim().replace(/^["']|["']$/g, '');
}

function mapLegacyStatus(s: LegacyRunnerCaseResult['status']): NormalizedExecutionStatus {
  switch (s) {
    case 'SUCCESS':
      return 'SUCCESS';
    case 'COMPILATION_ERROR':
      return 'COMPILATION_ERROR';
    case 'TIME_LIMIT':
      return 'TIME_LIMIT';
    case 'MEMORY_LIMIT':
      return 'MEMORY_LIMIT';
    case 'OUTPUT_LIMIT':
      return 'OUTPUT_LIMIT';
    case 'INTERNAL_ERROR':
      return 'EXECUTION_UNAVAILABLE';
    default:
      return 'RUNTIME_ERROR';
  }
}

export class LegacyRunnerProvider implements ExecutionProvider {
  readonly id = 'legacy_runner' as const;

  private getConfig() {
    return {
      url: cleanEnv(process.env.RUNNER_URL).replace(/\/+$/, ''),
      token: cleanEnv(process.env.RUNNER_TOKEN),
    };
  }

  isConfigured(): boolean {
    const { url, token } = this.getConfig();
    return Boolean(url && token);
  }

  async getSupportedLanguages(): Promise<SupportedLanguage[]> {
    return this.isConfigured() ? [LEGACY_PYTHON_LANGUAGE] : [];
  }

  private async callRunner(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    const { url, token } = this.getConfig();
    if (!url || !token) {
      return {
        provider: this.id,
        pending: false,
        tokens: [],
        error: 'Legacy runner is not configured.',
        results: req.cases.map((c) => ({
          caseId: c.id,
          isHidden: c.isHidden,
          status: 'CONFIGURATION_ERROR',
          stdout: null,
          stderr: 'Code execution service is not configured.',
          compileOutput: null,
          timeMs: 0,
          memoryKb: null,
        })),
      };
    }

    if (req.languageId !== LEGACY_PYTHON_LANGUAGE.id) {
      return {
        provider: this.id,
        pending: false,
        tokens: [],
        error: 'Legacy runner supports Python only.',
        results: req.cases.map((c) => ({
          caseId: c.id,
          isHidden: c.isHidden,
          status: 'CONFIGURATION_ERROR',
          stdout: null,
          stderr: 'Selected language is not supported by the legacy Python runner.',
          compileOutput: null,
          timeMs: 0,
          memoryKb: null,
        })),
      };
    }

    const timeLimitMs = Math.min(10000, Math.max(100, req.timeLimitMs || 2000));
    const memoryLimitMb = Math.round(normalizeMemoryLimitKb(req.memoryLimitKb, 262144) / 1024);

    let response: Response;
    try {
      response = await fetch(`${url}/v1/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          code: req.sourceCode,
          cases: req.cases.map((c) => ({ stdin: c.stdin || '' })),
          timeLimitMs,
          memoryLimitMb,
        }),
        signal: AbortSignal.timeout(90000),
      });
    } catch {
      return {
        provider: this.id,
        pending: false,
        tokens: [],
        error: 'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.',
        results: req.cases.map((c) => ({
          caseId: c.id,
          isHidden: c.isHidden,
          status: 'EXECUTION_UNAVAILABLE',
          stdout: null,
          stderr: 'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.',
          compileOutput: null,
          timeMs: 0,
          memoryKb: null,
        })),
      };
    }

    if (response.status === 503 || !response.ok) {
      const msg =
        response.status === 503
          ? 'Code execution service is busy. Please wait a moment and try again. You have not been penalized.'
          : 'Code execution service is temporarily unavailable. Your assessment attempt remains active. Please try again.';
      return {
        provider: this.id,
        pending: false,
        tokens: [],
        error: msg,
        results: req.cases.map((c) => ({
          caseId: c.id,
          isHidden: c.isHidden,
          status: 'EXECUTION_UNAVAILABLE',
          stdout: null,
          stderr: msg,
          compileOutput: null,
          timeMs: 0,
          memoryKb: null,
        })),
      };
    }

    const data = (await response.json()) as { results?: LegacyRunnerCaseResult[] };
    if (!Array.isArray(data.results) || data.results.length !== req.cases.length) {
      const msg = 'Execution service returned an invalid response.';
      return {
        provider: this.id,
        pending: false,
        tokens: [],
        error: msg,
        results: req.cases.map((c) => ({
          caseId: c.id,
          isHidden: c.isHidden,
          status: 'EXECUTION_UNAVAILABLE',
          stdout: null,
          stderr: msg,
          compileOutput: null,
          timeMs: 0,
          memoryKb: null,
        })),
      };
    }

    return {
      provider: this.id,
      pending: false,
      tokens: [],
      results: data.results.map((r, idx) => ({
        caseId: req.cases[idx]?.id,
        isHidden: req.cases[idx]?.isHidden,
        status: mapLegacyStatus(r.status),
        stdout: r.stdout || null,
        stderr: r.stderr || null,
        compileOutput: r.status === 'COMPILATION_ERROR' ? r.stderr : null,
        timeMs: r.timeMs || 0,
        memoryKb: r.memoryKb ?? null,
      })),
    };
  }

  async executeCode(req: ExecuteCodeRequest): Promise<ExecutionCaseResult> {
    const res = await this.callRunner({
      sourceCode: req.sourceCode,
      languageId: req.languageId,
      cases: [{ stdin: req.stdin || '', isHidden: false }],
      timeLimitMs: req.timeLimitMs,
      memoryLimitKb: req.memoryLimitKb,
    });
    return res.results[0];
  }

  async executeSampleTests(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    const publicCases = req.cases.filter((c) => !c.isHidden);
    if (publicCases.length === 0) {
      return { provider: this.id, pending: false, tokens: [], results: [] };
    }
    return this.callRunner({ ...req, cases: publicCases });
  }

  async submitAssessment(req: ExecuteBatchRequest): Promise<BatchExecutionResponse> {
    return this.callRunner(req);
  }

  async getExecutionStatus(tokens: string[]): Promise<BatchExecutionResponse> {
    return {
      provider: this.id,
      pending: false,
      tokens,
      results: [],
      error: 'Legacy runner executes synchronously and does not support token polling.',
    };
  }

  async getSubmissionResult(): Promise<ExecutionCaseResult> {
    return {
      status: 'CONFIGURATION_ERROR',
      stdout: null,
      stderr: 'Legacy runner executes synchronously and does not support token lookup.',
      compileOutput: null,
      timeMs: 0,
      memoryKb: null,
    };
  }

  async checkHealth(): Promise<ExecutionHealthReport> {
    const { url } = this.getConfig();
    if (!this.isConfigured()) {
      return {
        ok: false,
        provider: this.id,
        configured: false,
        reachable: false,
        latencyMs: null,
        languageCount: 0,
        error: 'RUNNER_URL and RUNNER_TOKEN are not configured.',
      };
    }

    const started = Date.now();
    try {
      const res = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(8000) });
      const latencyMs = Date.now() - started;
      const body = await res.json().catch(() => ({}));
      return {
        ok: res.ok && Boolean(body?.ok),
        provider: this.id,
        configured: true,
        reachable: res.ok,
        latencyMs,
        languageCount: 1,
        details: body,
        error: res.ok ? undefined : `Health endpoint returned HTTP ${res.status}`,
      };
    } catch {
      return {
        ok: false,
        provider: this.id,
        configured: true,
        reachable: false,
        latencyMs: Date.now() - started,
        languageCount: 0,
        error: 'Legacy runner health endpoint is unreachable.',
      };
    }
  }
}
