# Self-Hosted Compiler Architecture

## Overview

Code Arena integrates a Vercel-hosted Next.js 16 application with a self-hosted **Judge0 Community Edition (CE) / Extra CE** execution engine deployed on an authorized Linux virtual machine inside the college's Dell Blade Server infrastructure.

Because the college server sits behind a private IP address with no public IP prerequisite, connectivity from Vercel is established exclusively via an outbound **Cloudflare Tunnel (`cloudflared`)** protected by **Cloudflare Access Service Auth** and Judge0's `X-Auth-Token`.

```
Student Browser (Monaco Multi-Language IDE)
  │  Same-origin HTTPS + Signed HttpOnly Cookie (jit_student_session)
  ▼
Vercel Serverless Backend (Next.js App Router)
  ├── GET  /api/code/languages   (verified languages from Judge0 /languages)
  ├── GET  /api/code/health      (admin / internal health probe)
  ├── POST /api/code/run         (custom input or public sample cases ONLY)
  ├── POST /api/code/submit      (all public + hidden cases, server-side scoring)
  └── POST /api/code/status      (opaque jobId -> Judge0 tokens in Turso)
  │
  │  HTTPS + CF-Access-Client-Id + CF-Access-Client-Secret + X-Auth-Token
  ▼
Cloudflare Edge & Zero Trust Access (Service Auth Policy)
  │  Encrypted outbound tunnel (TCP 443 / UDP 7844; zero inbound college ports)
  ▼
College Dell Blade Server Linux VM (Private IP)
  ├── cloudflared daemon ──► http://127.0.0.1:2358
  └── Docker Compose (infra/judge0/docker-compose.yml)
        ├── codearena-judge0-server   (Loopback 127.0.0.1:2358 only)
        ├── codearena-judge0-workers  (Isolate sandboxes, ENABLE_NETWORK=false)
        ├── codearena-judge0-db       (PostgreSQL 16 + persistent volume)
        └── codearena-judge0-redis    (Redis 7 AOF + persistent volume)
```

## Core Design Principles

1. **Zero Browser-to-Judge0 Exposure**: Students communicate only with Code Arena's Next.js API routes. Neither `JUDGE0_API_URL`, `JUDGE0_API_KEY`, Cloudflare Access service credentials, nor raw Judge0 submission tokens ever reach browser JavaScript.
2. **Provider Abstraction** (`src/lib/execution/`):
   - `ExecutionProvider` interface (`src/lib/execution/types.ts`)
   - `SelfHostedJudge0Provider` (`src/lib/execution/providers/judge0.ts`)
   - `LegacyRunnerProvider` (`src/lib/execution/providers/legacy-runner.ts`) preserved behind `CODE_EXECUTION_PROVIDER` until Judge0 is live and verified.
   - Zero fallback to paid third-party Judge0 APIs (e.g., RapidAPI or public `ce.judge0.com`).
3. **Run Code vs. Submit Assessment Separation**:
   - **Run Code** (`/api/code/run`): Executes custom input or public sample cases (`is_hidden === false`) only. Never runs or leaks hidden test cases, and never awards marks.
   - **Submit Assessment** (`/api/code/submit`): Loads all test cases (including hidden cases) from Turso, enforces persistent duplicate-submission locking via `execution_jobs`, scores server-side (`src/lib/scoring.ts`), and persists results in `submissions`.
4. **Asynchronous Execution & Serverless Timeout Safety**:
   - `SelfHostedJudge0Provider` submits base64-encoded batches to `/submissions/batch` and polls up to `JUDGE0_MAX_POLL_MS` (default `25000` ms).
   - If execution is still in queue/processing at the serverless budget, the API returns HTTP `202 Accepted` with an opaque `jobId` backed by Turso's `execution_jobs` table, and the frontend polls `POST /api/code/status`.
5. **Failure Isolation**:
   - Outages return HTTP `503` with `isExecutionServiceError: true`. Student editor code is preserved in state and Turso (`answers`), no zero-mark penalty is recorded, and MCQ assessments continue operating independently.

## Key Repository Components

| Layer | Location |
| :--- | :--- |
| Execution Provider Facade | `src/lib/execution/index.ts` |
| Judge0 Provider | `src/lib/execution/providers/judge0.ts` |
| Legacy Runner Adapter | `src/lib/execution/providers/legacy-runner.ts` |
| Dynamic Language Mapper | `src/lib/execution/languages.ts` |
| Shared Evaluator & Job Store | `src/lib/execution/evaluator.ts`, `src/lib/execution/jobs.ts` |
| Execution API Routes | `src/app/api/code/{languages,health,run,submit,status}/route.ts` |
| Frontend Exam IDE | `src/app/student/test/[id]/page.tsx`, `src/components/editor/PythonMonacoEditor.tsx`, `src/components/exam/ConsolePanel.tsx` |
| Infrastructure Templates | `infra/judge0/`, `infra/cloudflare/` |
| Load Test Harness | `scripts/loadtest-judge0.mjs` |
