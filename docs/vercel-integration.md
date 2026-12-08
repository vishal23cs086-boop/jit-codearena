# Vercel Integration Guide

Code Arena remains hosted on **Vercel** (Next.js 16 App Router) and communicates with the college-hosted Judge0 instance exclusively from server-side Route Handlers (`/api/code/*`).

## 1. Required Vercel Environment Variables

Configure these in **Vercel Dashboard -> Project -> Settings -> Environment Variables** (Production / Preview as appropriate). **Never** expose any of these with a `NEXT_PUBLIC_` prefix and **never** commit real values to Git.

| Variable | Value / Format | Purpose |
| :--- | :--- | :--- |
| `CODE_EXECUTION_PROVIDER` | `self_hosted_judge0` (or `legacy_runner` / `disabled`) | Selects active execution backend. Keep `disabled` or `legacy_runner` until Judge0 + tunnel are verified. |
| `JUDGE0_API_URL` | `https://<RUNNER_HOSTNAME>` | Protected Cloudflare Tunnel HTTPS origin (paid RapidAPI / public `ce.judge0.com` URLs are rejected). |
| `JUDGE0_API_KEY` | `<AUTHN_TOKEN>` | Sent server-side as `X-Auth-Token` to Judge0. |
| `CLOUDFLARE_CLIENT_ID` | `<CF_ACCESS_CLIENT_ID>` | Sent server-side as `CF-Access-Client-Id`. |
| `CLOUDFLARE_CLIENT_SECRET` | `<CF_ACCESS_CLIENT_SECRET>` | Sent server-side as `CF-Access-Client-Secret`. |
| `INTERNAL_HEALTH_TOKEN` | Random 32+ char string | Optional header secret (`X-Internal-Health-Key`) for automated `/api/code/health` probes. |

### Optional Serverless Polling & Cache Tuning

| Variable | Default | Notes |
| :--- | :--- | :--- |
| `JUDGE0_MAX_POLL_MS` | `25000` | Max synchronous poll window per `/api/code/run` or `/api/code/submit` call before returning HTTP `202 Accepted` (`jobId`). Tune below your Vercel plan's function timeout limit. |
| `JUDGE0_POLL_INTERVAL_MS` | `350` | Initial poll interval (backs off up to `1000` ms). |
| `JUDGE0_LANGUAGE_CACHE_TTL_MS` | `300000` | In-memory cache TTL (5 min) for `GET /languages` inside each serverless instance. |

> **Legacy Fallback Preservation**: Existing `RUNNER_URL` and `RUNNER_TOKEN` variables remain supported when `CODE_EXECUTION_PROVIDER` is `legacy_runner` or unset. Remove/switch only after the new Judge0 integration passes end-to-end verification.

## 2. Asynchronous Execution & Vercel Timeout Handling

Vercel Serverless Functions have strict per-invocation execution duration limits (plan-dependent). To prevent timeouts during compilation spikes (e.g., C++/Java/Rust under 100-student load):

1. `/api/code/run` and `/api/code/submit` dispatch a single batch request (`POST /submissions/batch?base64_encoded=true`) to Judge0.
2. The Route Handler polls Judge0 up to `JUDGE0_MAX_POLL_MS`.
3. If Judge0 completes within that window, the Route Handler finalizes the result and returns `HTTP 200`.
4. If Judge0 jobs are still `In Queue` (`1`) or `Processing` (`2`), the Route Handler creates an opaque `jobId` record in Turso (`execution_jobs`) mapping `jobId -> judge0_tokens` and returns **`HTTP 202 Accepted`** with `{ pending: true, jobId }`.
5. The frontend polls `POST /api/code/status` with `{ jobId }` until completion (`200`) or failure (`503`). Raw Judge0 tokens never leave the server.

## 3. Verifying the Deployed Vercel Integration

1. Deploy with `CODE_EXECUTION_PROVIDER=self_hosted_judge0` and all server-side env vars configured.
2. Check `/api/code/health` using an admin session or `INTERNAL_HEALTH_TOKEN`:
   ```bash
   curl -sS -H "X-Internal-Health-Key: <INTERNAL_HEALTH_TOKEN>" \
     https://<YOUR_VERCEL_APP>/api/code/health
   ```
   Confirm `ok: true`, `reachable: true`, and `languageCount > 0`.
3. Log in as a test student, open a coding assessment, verify the language selector populates from `/api/code/languages`, and test:
   - Sample **Run Code** and **Custom Input**
   - **Submit Code** (confirming hidden test cases evaluate server-side and grades save to Turso)
   - Graceful `503` handling when the tunnel is temporarily stopped (code preserved, no zero-mark penalty, MCQ unaffected).
