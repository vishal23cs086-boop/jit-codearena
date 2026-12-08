# Cloudflare Tunnel & Zero Trust Service Auth Templates

Templates for securely connecting Vercel's serverless backend to the self-hosted Judge0 service running on a private-IP college Dell Blade Server VM.

## Architecture

```
Vercel Serverless Backend (Code Arena)
  │  HTTPS + CF-Access-Client-Id + CF-Access-Client-Secret + X-Auth-Token
  ▼
Cloudflare Edge (Zero Trust Access Service Auth Policy)
  │  Outbound encrypted tunnel (443/TCP, 7844/UDP)
  ▼
College Dell Blade Server VM (cloudflared)
  │  Loopback HTTP only
  ▼
127.0.0.1:2358 (Judge0 CE / Extra CE)
```

## Required College IT Firewall Permissions (Outbound Only)

- **No inbound ports** need to be opened on the college firewall.
- Only **outbound** connections from the VM to Cloudflare Edge are required:
  - `TCP 443` (HTTPS / HTTP2 tunnel fallback)
  - `UDP 7844` (QUIC tunnel transport; optional if college blocks UDP, set `protocol: http2` in `config.yml`)
  - Outbound DNS resolution (`UDP/TCP 53`)

## Cloudflare Access Service Auth Configuration

1. Create a **Tunnel** in Cloudflare Zero Trust (`Networks -> Tunnels`) and route `<RUNNER_HOSTNAME>` to `http://127.0.0.1:2358`.
2. Create a **Service Token** (`Access -> Service Auth -> Service Tokens`):
   - Copy `CF-Access-Client-Id` and `CF-Access-Client-Secret` (shown once).
3. Create an **Access Application** (`Access -> Applications -> Self-hosted`) for `<RUNNER_HOSTNAME>`:
   - Add a Policy with **Action: Service Auth** (NOT Allow with email OTP!) and **Include -> Service Token** selecting your token.
   - Do **not** include browser/interactive login rules on this machine-to-machine policy, or Cloudflare will return HTTP `302` HTML redirects to Vercel.
4. Check Cloudflare Security / WAF settings for `<RUNNER_HOSTNAME>`:
   - Ensure Bot Fight Mode / Managed Challenge does not intercept API calls carrying valid Service Token headers (Code Arena detects `3xx` redirects or HTML responses and fails safely with `CONFIGURATION_ERROR` / HTTP `503`).

## Required Vercel Server-Side Environment Variables

Configure these in **Vercel -> Project Settings -> Environment Variables** (never prefix with `NEXT_PUBLIC_`):

```env
CODE_EXECUTION_PROVIDER=self_hosted_judge0
JUDGE0_API_URL=https://<RUNNER_HOSTNAME>
JUDGE0_API_KEY=<AUTHN_TOKEN_FROM_JUDGE0_ENV>
CLOUDFLARE_CLIENT_ID=<CF_ACCESS_CLIENT_ID>
CLOUDFLARE_CLIENT_SECRET=<CF_ACCESS_CLIENT_SECRET>
INTERNAL_HEALTH_TOKEN=<RANDOM_32_PLUS_CHAR_SECRET>
```

Optional tuning:
- `JUDGE0_MAX_POLL_MS=25000`
- `JUDGE0_POLL_INTERVAL_MS=350`
- `JUDGE0_LANGUAGE_CACHE_TTL_MS=300000`

## Verifying Machine-to-Machine Authentication

1. Verify unauthenticated requests are blocked at Cloudflare Edge (must NOT reach Judge0):
   ```bash
   curl -i https://<RUNNER_HOSTNAME>/about
   # Expected: 302 redirect to Cloudflare Access or 403 Forbidden
   ```
2. Verify Service Token + Judge0 `X-Auth-Token` succeeds cleanly with JSON (`200 OK`):
   ```bash
   curl -sS -i \
     -H "CF-Access-Client-Id: <CF_ACCESS_CLIENT_ID>" \
     -H "CF-Access-Client-Secret: <CF_ACCESS_CLIENT_SECRET>" \
     -H "X-Auth-Token: <JUDGE0_API_KEY>" \
     https://<RUNNER_HOSTNAME>/languages
   ```
3. Verify from the **deployed Vercel backend** (never declare verified until tested from Vercel):
   ```bash
   curl -sS -i \
     -H "X-Internal-Health-Key: <INTERNAL_HEALTH_TOKEN>" \
     https://<YOUR_VERCEL_DOMAIN>/api/code/health
   ```
   Expected JSON: `{"ok":true,"provider":"self_hosted_judge0","configured":true,"reachable":true,"languageCount":...}`.
