// ==============================================================================
// Code Arena - Execution Engine Provider Interfaces & Normalized Types
// ==============================================================================

export type ExecutionProviderId = 'self_hosted_judge0' | 'legacy_runner' | 'disabled';

export type NormalizedExecutionStatus =
  | 'IN_QUEUE'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'WRONG_ANSWER'
  | 'COMPILATION_ERROR'
  | 'RUNTIME_ERROR'
  | 'TIME_LIMIT'
  | 'MEMORY_LIMIT'
  | 'OUTPUT_LIMIT'
  | 'EXECUTION_UNAVAILABLE'
  | 'CONFIGURATION_ERROR';

export interface SupportedLanguage {
  /** Verified numeric ID from Judge0 GET /languages (never invented). */
  id: number;
  /** Canonical slug, e.g. 'python', 'cpp', 'java', 'javascript'. */
  key: string;
  /** Exact display name returned by the execution engine, e.g. 'Python (3.8.1)'. */
  name: string;
  /** Extracted compiler/runtime version if available in name. */
  version?: string;
  /** Monaco Editor language identifier. */
  monacoLanguage: string;
  /** Whether the language has a compilation step. */
  isCompiled: boolean;
  /** Clean starter template used when the question has no language-specific template. */
  starterCode: string;
}

export interface ExecutionCaseInput {
  id?: string;
  stdin: string;
  isHidden?: boolean;
}

export interface ExecutionCaseResult {
  caseId?: string;
  isHidden?: boolean;
  status: NormalizedExecutionStatus;
  judge0StatusId?: number;
  judge0StatusDescription?: string;
  stdout: string | null;
  stderr: string | null;
  compileOutput: string | null;
  timeMs: number;
  memoryKb: number | null;
  token?: string;
}

export interface ExecuteCodeRequest {
  sourceCode: string;
  languageId: number;
  stdin?: string;
  timeLimitMs?: number;
  memoryLimitKb?: number;
}

export interface ExecuteBatchRequest {
  sourceCode: string;
  languageId: number;
  cases: ExecutionCaseInput[];
  timeLimitMs?: number;
  memoryLimitKb?: number;
}

export interface BatchExecutionResponse {
  provider: ExecutionProviderId;
  pending: boolean;
  tokens: string[];
  results: ExecutionCaseResult[];
  error?: string;
}

export interface ExecutionHealthReport {
  ok: boolean;
  provider: ExecutionProviderId;
  configured: boolean;
  reachable: boolean;
  latencyMs: number | null;
  languageCount: number;
  details?: Record<string, unknown>;
  error?: string;
}

export interface ExecutionProvider {
  readonly id: ExecutionProviderId;
  isConfigured(): boolean;
  getSupportedLanguages(options?: { forceRefresh?: boolean }): Promise<SupportedLanguage[]>;
  executeCode(req: ExecuteCodeRequest): Promise<ExecutionCaseResult>;
  executeSampleTests(req: ExecuteBatchRequest): Promise<BatchExecutionResponse>;
  submitAssessment(req: ExecuteBatchRequest): Promise<BatchExecutionResponse>;
  getExecutionStatus(tokens: string[]): Promise<BatchExecutionResponse>;
  getSubmissionResult(token: string): Promise<ExecutionCaseResult>;
  checkHealth(): Promise<ExecutionHealthReport>;
}
