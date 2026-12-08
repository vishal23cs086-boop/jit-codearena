#!/usr/bin/env node
// ==============================================================================
// Code Arena - Judge0 / Self-Hosted Compiler Load-Testing Script
// ==============================================================================
// Measures multi-language execution capacity at configurable concurrency levels
// (10, 25, 50, 100 virtual students).
//
// IMPORTANT:
//   - Never run uncontrolled load tests against a live production exam.
//   - Simulated concurrent HTTP requests != simultaneous Judge0 worker execution;
//     actual parallel execution is bounded by the server's Judge0 worker COUNT.
//   - Do not claim 100-student capacity until benchmarks pass on target hardware.
//
// Usage examples:
//   JUDGE0_API_URL=https://runner.<domain> JUDGE0_API_KEY=... \
//   CLOUDFLARE_CLIENT_ID=... CLOUDFLARE_CLIENT_SECRET=... \
//   ALLOW_LOADTEST=true node scripts/loadtest-judge0.mjs --levels 10,25,50,100
//
// Dry-run validation (no network traffic):
//   node scripts/loadtest-judge0.mjs --dry-run

import { performance } from 'node:perf_hooks';

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    levels: (process.env.CONCURRENCY_LEVELS || process.env.CONCURRENCY || '10,25,50,100')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0),
    durationSec: Number(process.env.DURATION_SEC || 0),
    iterations: Number(process.env.ITERATIONS_PER_STUDENT || 1),
    rampMs: Number(process.env.RAMP_MS || 500),
    cpuTimeLimit: Number(process.env.CPU_TIME_LIMIT_SEC || 2),
    wallTimeLimit: Number(process.env.WALL_TIME_LIMIT_SEC || 5),
    memoryLimitKb: Number(process.env.MEMORY_LIMIT_KB || 131072),
    maxPollMs: Number(process.env.MAX_POLL_MS || 45000),
    pollIntervalMs: Number(process.env.POLL_INTERVAL_MS || 400),
    pauseBetweenLevelsMs: Number(process.env.PAUSE_BETWEEN_LEVELS_MS || 3000),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--levels' && argv[i + 1]) {
      opts.levels = argv[++i]
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } else if (arg === '--duration' && argv[i + 1]) {
      opts.durationSec = Number(argv[++i]);
    } else if (arg === '--iterations' && argv[i + 1]) {
      opts.iterations = Number(argv[++i]);
    }
  }
  return opts;
}

const SAMPLE_PROGRAMS = [
  {
    key: 'python',
    matcher: (n) => n.startsWith('python') && !n.includes('pypy'),
    source: 'a, b = map(int, input().split())\nprint(a + b)\n',
    stdin: '17 25\n',
    expected: '42',
  },
  {
    key: 'c',
    matcher: (n) => /^c\b/.test(n) && !n.startsWith('c++') && !n.startsWith('c#'),
    source:
      '#include <stdio.h>\nint main(void){ int a=0,b=0; if(scanf("%d %d",&a,&b)==2) printf("%d\\n",a+b); return 0; }\n',
    stdin: '17 25\n',
    expected: '42',
  },
  {
    key: 'cpp',
    matcher: (n) => n.startsWith('c++') || n.includes('g++') || n.includes('clang++'),
    source:
      '#include <iostream>\nusing namespace std;\nint main(){ int a=0,b=0; if(cin>>a>>b) cout<<(a+b)<<"\\n"; return 0; }\n',
    stdin: '17 25\n',
    expected: '42',
  },
  {
    key: 'java',
    matcher: (n) => /^java\b/.test(n) && !n.includes('javascript'),
    source:
      'import java.util.*;\npublic class Main { public static void main(String[] args){ Scanner s=new Scanner(System.in); if(s.hasNextInt()){ int a=s.nextInt(), b=s.nextInt(); System.out.println(a+b); } } }\n',
    stdin: '17 25\n',
    expected: '42',
  },
  {
    key: 'javascript',
    matcher: (n) => n.includes('javascript') || n.includes('node.js'),
    source:
      'const fs=require("fs"); const [a,b]=fs.readFileSync(0,"utf8").trim().split(/\\s+/).map(Number); console.log(a+b);\n',
    stdin: '17 25\n',
    expected: '42',
  },
];

function cleanEnv(v) {
  return (v || '').trim().replace(/^["']|["']$/g, '');
}

function buildHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const apiKey = cleanEnv(process.env.JUDGE0_API_KEY);
  const cfId = cleanEnv(process.env.CLOUDFLARE_CLIENT_ID);
  const cfSecret = cleanEnv(process.env.CLOUDFLARE_CLIENT_SECRET);
  if (apiKey) headers['X-Auth-Token'] = apiKey;
  if (cfId && cfSecret) {
    headers['CF-Access-Client-Id'] = cfId;
    headers['CF-Access-Client-Secret'] = cfSecret;
  }
  return headers;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const fromB64 = (s) => (s ? Buffer.from(s, 'base64').toString('utf8') : '');
const pct = (sorted, p) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
const avg = (arr) => (arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length);

async function discoverLanguages(baseUrl, headers) {
  const res = await fetch(`${baseUrl}/languages`, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`GET /languages returned HTTP ${res.status}`);
  }
  const raw = await res.json();
  if (!Array.isArray(raw)) {
    throw new Error('GET /languages did not return an array');
  }

  const active = raw.filter((l) => l && Number.isFinite(Number(l.id)) && l.name && !l.is_archived);
  const resolved = [];
  for (const spec of SAMPLE_PROGRAMS) {
    const match = active.find((l) => spec.matcher(String(l.name).toLowerCase()));
    if (match) {
      resolved.push({
        ...spec,
        languageId: Number(match.id),
        languageName: String(match.name),
      });
    }
  }
  return resolved;
}

async function runSingleExecution(baseUrl, headers, program, opts) {
  const started = performance.now();
  try {
    const createRes = await fetch(`${baseUrl}/submissions?base64_encoded=true`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        source_code: b64(program.source),
        language_id: program.languageId,
        stdin: b64(program.stdin),
        cpu_time_limit: opts.cpuTimeLimit,
        wall_time_limit: opts.wallTimeLimit,
        memory_limit: opts.memoryLimitKb,
        enable_network: false,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!createRes.ok) {
      return {
        ok: false,
        timedOut: false,
        language: program.key,
        reason: `HTTP_${createRes.status}`,
        latencyMs: performance.now() - started,
        execTimeMs: null,
        queueOverheadMs: null,
      };
    }

    const created = await createRes.json();
    const token = created?.token;
    if (!token) {
      return {
        ok: false,
        timedOut: false,
        language: program.key,
        reason: 'NO_TOKEN',
        latencyMs: performance.now() - started,
        execTimeMs: null,
        queueOverheadMs: null,
      };
    }

    const deadline = performance.now() + opts.maxPollMs;
    let delay = opts.pollIntervalMs;

    while (performance.now() < deadline) {
      await sleep(delay);
      const pollRes = await fetch(
        `${baseUrl}/submissions/${encodeURIComponent(token)}?base64_encoded=true&fields=status,stdout,stderr,compile_output,time,memory`,
        { headers, signal: AbortSignal.timeout(10000) }
      );
      if (!pollRes.ok) {
        return {
          ok: false,
          timedOut: false,
          language: program.key,
          reason: `POLL_HTTP_${pollRes.status}`,
          latencyMs: performance.now() - started,
          execTimeMs: null,
          queueOverheadMs: null,
        };
      }

      const sub = await pollRes.json();
      const statusId = sub?.status?.id;
      if (statusId === 1 || statusId === 2) {
        delay = Math.min(1000, Math.round(delay * 1.2));
        continue;
      }

      const totalLatencyMs = performance.now() - started;
      const execTimeMs = sub?.time ? Math.round(parseFloat(sub.time) * 1000) : 0;
      const queueOverheadMs = Math.max(0, totalLatencyMs - execTimeMs);
      const stdout = fromB64(sub?.stdout).trim();

      if (statusId === 3 && stdout === program.expected) {
        return {
          ok: true,
          timedOut: false,
          language: program.key,
          reason: 'ACCEPTED',
          latencyMs: totalLatencyMs,
          execTimeMs,
          queueOverheadMs,
        };
      }

      return {
        ok: false,
        timedOut: statusId === 5,
        language: program.key,
        reason: sub?.status?.description || `STATUS_${statusId}`,
        latencyMs: totalLatencyMs,
        execTimeMs,
        queueOverheadMs,
      };
    }

    return {
      ok: false,
      timedOut: true,
      language: program.key,
      reason: 'CLIENT_POLL_TIMEOUT',
      latencyMs: performance.now() - started,
      execTimeMs: null,
      queueOverheadMs: null,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return {
      ok: false,
      timedOut: isTimeout,
      language: program.key,
      reason: isTimeout ? 'HTTP_TIMEOUT' : 'NETWORK_ERROR',
      latencyMs: performance.now() - started,
      execTimeMs: null,
      queueOverheadMs: null,
    };
  }
}

async function runConcurrencyLevel(baseUrl, headers, programs, concurrency, opts) {
  console.log(`\n--- Running concurrency level: ${concurrency} virtual students ---`);
  const results = [];
  const wallStart = performance.now();
  const stopAt = opts.durationSec > 0 ? wallStart + opts.durationSec * 1000 : null;

  const worker = async (studentIdx) => {
    if (opts.rampMs > 0) {
      await sleep(Math.random() * opts.rampMs);
    }
    let iter = 0;
    while (true) {
      if (stopAt !== null) {
        if (performance.now() >= stopAt) break;
      } else if (iter >= opts.iterations) {
        break;
      }
      const prog = programs[(studentIdx + iter) % programs.length];
      results.push(await runSingleExecution(baseUrl, headers, prog, opts));
      iter += 1;
    }
  };

  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const totalSec = Math.max(0.001, (performance.now() - wallStart) / 1000);

  const okCount = results.filter((r) => r.ok).length;
  const failCount = results.length - okCount;
  const timeoutCount = results.filter((r) => r.timedOut).length;

  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const queueOverheads = results
    .map((r) => r.queueOverheadMs)
    .filter((v) => typeof v === 'number')
    .sort((a, b) => a - b);
  const execTimes = results
    .map((r) => r.execTimeMs)
    .filter((v) => typeof v === 'number')
    .sort((a, b) => a - b);

  const byReason = {};
  const byLang = {};
  for (const r of results) {
    byReason[r.reason] = (byReason[r.reason] || 0) + 1;
    if (!byLang[r.language]) byLang[r.language] = { ok: 0, fail: 0 };
    if (r.ok) byLang[r.language].ok += 1;
    else byLang[r.language].fail += 1;
  }

  console.log(`Total Requests: ${results.length}  Duration: ${totalSec.toFixed(2)}s  Throughput: ${(results.length / totalSec).toFixed(2)} exec/s`);
  console.log(`Successful: ${okCount}  Failed: ${failCount}  Timeouts: ${timeoutCount}`);
  console.log(
    `Round-Trip Latency (ms): avg=${avg(latencies).toFixed(0)}  p50=${pct(latencies, 50).toFixed(0)}  p95=${pct(latencies, 95).toFixed(0)}  p99=${pct(latencies, 99).toFixed(0)}  max=${(latencies.at(-1) || 0).toFixed(0)}`
  );
  console.log(
    `Estimated Queue+Compile+Network Overhead (ms): avg=${avg(queueOverheads).toFixed(0)}  p95=${pct(queueOverheads, 95).toFixed(0)}`
  );
  console.log(
    `Judge0 Reported Run Time (ms): avg=${avg(execTimes).toFixed(0)}  p95=${pct(execTimes, 95).toFixed(0)}`
  );
  console.log('By Language:', byLang);
  console.log('By Status/Reason:', byReason);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const baseUrl = cleanEnv(process.env.JUDGE0_API_URL).replace(/\/+$/, '');

  if (opts.dryRun) {
    console.log('DRY RUN MODE: No HTTP requests sent.');
    console.log('Configured concurrency levels:', opts.levels);
    console.log('Sample test languages defined:', SAMPLE_PROGRAMS.map((p) => p.key));
    console.log('Limits:', {
      cpuTimeLimitSec: opts.cpuTimeLimit,
      wallTimeLimitSec: opts.wallTimeLimit,
      memoryLimitKb: opts.memoryLimitKb,
      maxPollMs: opts.maxPollMs,
    });
    return;
  }

  if (process.env.ALLOW_LOADTEST !== 'true') {
    console.error('Refusing to run: set ALLOW_LOADTEST=true to confirm non-production load testing.');
    process.exit(1);
  }
  if (!baseUrl) {
    console.error('Missing JUDGE0_API_URL. Provide the target Judge0 or tunnel endpoint via environment variable.');
    process.exit(1);
  }
  if (baseUrl.includes('rapidapi.com') || baseUrl === 'https://ce.judge0.com') {
    console.error('Refusing to load-test public or paid Judge0 endpoints.');
    process.exit(1);
  }

  const headers = buildHeaders();
  console.log(`Discovering verified languages from ${baseUrl}/languages ...`);
  const programs = await discoverLanguages(baseUrl, headers);
  if (programs.length === 0) {
    console.error('No matching languages (Python/C/C++/Java/JavaScript) found on target Judge0 instance.');
    process.exit(1);
  }

  console.log(
    'Verified languages for load test:',
    programs.map((p) => `${p.key} (id=${p.languageId}: ${p.languageName})`).join(', ')
  );
  console.log(
    'NOTE: Simulated concurrent HTTP requests do not guarantee simultaneous Judge0 worker execution; true parallelism depends on server worker COUNT and hardware.'
  );

  for (let i = 0; i < opts.levels.length; i++) {
    await runConcurrencyLevel(baseUrl, headers, programs, opts.levels[i], opts);
    if (i < opts.levels.length - 1 && opts.pauseBetweenLevelsMs > 0) {
      await sleep(opts.pauseBetweenLevelsMs);
    }
  }
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
