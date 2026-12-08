# Security Review & Examination Hardening

## 1. Threat Model & Implemented Controls

| Asset / Risk | Control Implemented | Location |
| :--- | :--- | :--- |
| **Untrusted student code** | Executed exclusively inside Judge0 Isolate sandboxes (`ENABLE_NETWORK=false`, CPU/wall/memory/stack/file/process limits). Never executed inside Next.js. | `infra/judge0/judge0.conf.example`, `src/lib/execution/providers/judge0.ts` |
| **Private server exposure** | Judge0 binds only to `127.0.0.1:2358`. No public IP or open inbound firewall ports. Access flows only through `cloudflared`. | `infra/judge0/docker-compose.yml`, `infra/cloudflare/config.yml.example` |
| **Tunnel & API authentication** | Dual-layer server-to-server auth: Cloudflare Access Service Auth (`CF-Access-Client-Id` / `CF-Access-Client-Secret`) + Judge0 `X-Auth-Token`. Verified exclusively on Vercel backend. | `src/lib/execution/providers/judge0.ts` |
| **Raw Judge0 token exposure** | Raw Judge0 submission tokens are stored only in Turso `execution_jobs` (`judge0_tokens`). Browsers receive only opaque `jobId` (`job-<uuid>`). | `src/lib/execution/jobs.ts`, `src/app/api/code/status/route.ts` |
| **Hidden test case leakage** | Run Code (`/api/code/run` & `executeSampleTests`) filters out `is_hidden === true` before sending to Judge0. Submit Assessment strips hidden `input`, `expected_output`, and `actual_output` from responses and never sends expected outputs to Judge0. | `src/app/api/code/run/route.ts`, `src/lib/execution/evaluator.ts`, `src/lib/execution/providers/judge0.ts` |
| **Client-side score tampering** | Marks are calculated exclusively on the server (`calculateSubmissionScore`) using DB question marks, DB time limits, DB test cases, and DB attempt counts. | `src/lib/execution/jobs.ts`, `src/app/api/code/submit/route.ts` |
| **Unauthorized status polling / cross-student access** | Every `/api/code/status` request validates `jit_student_session`, verifies `job.student_id === session.id`, and re-runs `verifyQuestionForStudentAttempt` (ownership, year, active status, deadline, assigned question). | `src/app/api/code/status/route.ts` |
| **Duplicate submission races** | Partial unique index `idx_execution_jobs_active_submit` in Turso blocks concurrent in-flight submissions across all Vercel instances (`409`), plus a 5s identical-code guard and atomic `PENDING -> FINALIZING` claim on polling. | `src/lib/turso.ts`, `src/lib/execution/jobs.ts` |
| **DoS & oversized payloads** | Source code capped at `64 KB`, stdin at `256 KB`, per-student execution rate limiting (`run`, `submit`, `status`), and container `mem_limit`/`pids_limit`. | `src/lib/execution/index.ts`, `infra/judge0/docker-compose.yml` |
| **Health endpoint exposure** | `/api/code/health` requires an `admin` session or `X-Internal-Health-Key` (`INTERNAL_HEALTH_TOKEN` ≥ 16 chars) and strips all URLs, IPs, and secrets. | `src/app/api/code/health/route.ts` |
| **No paid API fallback** | `SelfHostedJudge0Provider.isConfigured()` explicitly rejects `rapidapi.com`, `ce.judge0.com`, and `extra-ce.judge0.com`. | `src/lib/execution/providers/judge0.ts` |

## 2. Operational Recommendations & College IT Gate

1. **College IT Sign-Off Required Before Go-Live**:
   - Approve VM provisioning, `privileged: true` container usage for Isolate, and any cgroup kernel flags.
   - Approve outbound `TCP 443` (and optional `UDP 7844`) for `cloudflared`, and confirm inbound port `2358` is blocked from campus/external networks.
2. **Secret Rotation**:
   - Rotate `AUTHN_TOKEN`, `CLOUDFLARE_CLIENT_SECRET`, `INTERNAL_HEALTH_TOKEN`, `POSTGRES_PASSWORD`, and `REDIS_PASSWORD` before each major semester exam cycle.
3. **Cross-Instance Rate Limiting Note**:
   - `checkExecutionRateLimit()` in `src/lib/execution/index.ts` is per serverless instance; pair it with **Cloudflare WAF Rate Limiting** on your Vercel/domain edge for strict global per-IP/session throttling under DoS attempts.
4. **Compiler Options & File Flags**:
   - Keep `ENABLE_COMPILER_OPTIONS=false`, `ENABLE_COMMAND_LINE_ARGUMENTS=false`, and `ENABLE_ADDITIONAL_FILES=false` in `infra/judge0/judge0.conf`.
