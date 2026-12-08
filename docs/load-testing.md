# Load Testing Guide (10 / 25 / 50 / 100 Concurrent Students)

> **Capacity Notice**: Code Arena does **not** claim 100-simultaneous-student support until progressive load tests have been executed against the actual Dell Blade Server VM, Cloudflare Tunnel, and Judge0 worker configuration with acceptable latency, zero unexpected failures, and observed CPU/RAM headroom.

## 1. Simulated Concurrency vs. Simultaneous Worker Execution

- **Simulated Concurrent HTTP Requests**: Running `CONCURRENCY=100` in `scripts/loadtest-judge0.mjs` launches 100 virtual student coroutines submitting requests concurrently over HTTPS.
- **Simultaneous Judge0 Worker Execution**: True parallel code compilation/execution on the VM is bounded by Judge0's `COUNT` setting (number of worker processes) and available host vCPU cores, RAM, and disk IOPS.
- When concurrent requests exceed `COUNT`, excess submissions queue safely in **Redis** while Vercel/clients poll via HTTP `202 Accepted` (`POST /api/code/status`) or wait within `JUDGE0_MAX_POLL_MS`.

## 2. Pre-Test Server Inspection Checklist (College IT)

Before selecting `COUNT` in `infra/judge0/.env`:
1. Inspect VM vCPUs (`nproc`), RAM (`free -h`), swap, and disk type (`lsblk -d -o name,rota,size`).
2. Confirm container memory ceilings in `infra/judge0/docker-compose.yml` fit comfortably inside total VM RAM with OS headroom.
3. Monitor host metrics in a separate SSH session during every test stage:
   ```bash
   vmstat 2
   docker stats --no-stream
   ```

## 3. Progressive Load-Test Procedure

Use `scripts/loadtest-judge0.mjs` **only against a staging/pre-exam environment** (never during a live exam). The script automatically discovers verified Python, C, C++, Java, and JavaScript IDs from `/languages` and rotates submissions across them.

### Dry-Run Validation (No Traffic)
```bash
node scripts/loadtest-judge0.mjs --dry-run
```

### Progressive Benchmark Run (`10 -> 25 -> 50 -> 100`)
```bash
JUDGE0_API_URL="https://<RUNNER_HOSTNAME>" \
JUDGE0_API_KEY="<AUTHN_TOKEN>" \
CLOUDFLARE_CLIENT_ID="<CF_ACCESS_CLIENT_ID>" \
CLOUDFLARE_CLIENT_SECRET="<CF_ACCESS_CLIENT_SECRET>" \
ALLOW_LOADTEST=true \
CONCURRENCY_LEVELS=10,25,50,100 \
ITERATIONS_PER_STUDENT=2 \
node scripts/loadtest-judge0.mjs
```

Optional duration-based soak test (e.g., 60 seconds at 50 students):
```bash
ALLOW_LOADTEST=true CONCURRENCY_LEVELS=50 DURATION_SEC=60 node scripts/loadtest-judge0.mjs
```

## 4. Metrics Measured

The script reports per concurrency level:
- **Successful / Failed executions & Timeout count**
- **Throughput** (executions/sec)
- **Round-Trip Latency**: average, p50, p95, p99, max (ms)
- **Estimated Queue + Compile + Network Overhead**: round-trip latency minus Judge0-reported program execution `time` (ms)
- **Judge0 Reported Run Time**: average and p95 (ms)
- **Breakdown by language** and **failure reason**

## 5. Benchmark Results Log (Complete After Live Server Testing)

| Virtual Students | Judge0 `COUNT` | Success / Total | Timeouts | Throughput (exec/s) | p95 Latency (ms) | p99 Latency (ms) | Peak CPU % | Peak RAM Used | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 10 | `TBD` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | Not yet run |
| 25 | `TBD` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | Not yet run |
| 50 | `TBD` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | Not yet run |
| 100 | `TBD` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | `Pending` | Not yet run |
