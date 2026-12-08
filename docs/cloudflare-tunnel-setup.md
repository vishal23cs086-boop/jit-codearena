# Cloudflare Tunnel & Access Setup Guide

This guide describes how to expose the private-IP college Judge0 service securely to Code Arena's Vercel serverless backend using **Cloudflare Tunnel (`cloudflared`)** and **Cloudflare Zero Trust Access Service Auth**, without requiring a public IP or opening inbound firewall ports.

> **Important**: Cloudflare connectivity has NOT been verified until tested from the deployed Vercel backend against your live tunnel and Zero Trust policy.

## 1. College IT Firewall Requirements

Request **outbound-only** network permissions for the authorized Linux VM:

| Direction | Destination | Port / Protocol | Purpose |
| :--- | :--- | :--- | :--- |
| **Outbound** | Cloudflare Edge (`*.argotunnel.com` / Cloudflare Tunnel IPs) | `TCP 443` | HTTPS / HTTP2 tunnel control & data plane |
| **Outbound** | Cloudflare Edge (optional, recommended) | `UDP 7844` | QUIC tunnel transport (falls back to TCP 443 if blocked) |
| **Outbound** | College / Public DNS | `UDP/TCP 53` | DNS resolution |
| **Inbound** | Any external / LAN client to port `2358` | **DENY ALL** | Judge0 remains loopback-only (`127.0.0.1:2358`) |

## 2. Create the Tunnel in Cloudflare Zero Trust

1. Open **Cloudflare Zero Trust -> Networks -> Tunnels**.
2. Create a tunnel (e.g., `codearena-college-runner`).
3. Add a **Public Hostname** route:
   - Subdomain / Domain: `<RUNNER_HOSTNAME>` (e.g., `runner.<your-domain>`)
   - Service Type: `HTTP`
   - URL: `127.0.0.1:2358`
4. Record the generated `TUNNEL_TOKEN` (keep secret; never commit to Git).

Templates are provided in:
- `infra/cloudflare/config.yml.example`
- `infra/cloudflare/.env.example`
- `infra/cloudflare/docker-compose.cloudflared.yml`

## 3. Configure `cloudflared` on the Dell Blade Server VM

Either run `cloudflared` as a systemd service (`cloudflared service install <TUNNEL_TOKEN>`) or via Docker Compose:

```bash
cd /opt/codearena/infra/cloudflare
cp .env.example .env
chmod 600 .env
# Populate TUNNEL_TOKEN in .env
docker compose -f docker-compose.cloudflared.yml up -d
```

If the college firewall blocks UDP `7844`, force HTTP/2 by adding `--protocol http2` to the `cloudflared` command (or `protocol: http2` in `config.yml`).

## 4. Protect the Endpoint with Cloudflare Access Service Auth

1. Go to **Zero Trust -> Access -> Service Auth -> Service Tokens**.
2. Click **Create Service Token** (e.g., `codearena-vercel-backend`).
3. Save `Client ID` (`CLOUDFLARE_CLIENT_ID`) and `Client Secret` (`CLOUDFLARE_CLIENT_SECRET`).
4. Go to **Zero Trust -> Access -> Applications -> Add an application -> Self-hosted**.
5. Set Application Domain to `<RUNNER_HOSTNAME>`.
6. Create a Policy:
   - **Action**: `Service Auth` (do **not** use `Allow` with interactive login methods)
   - **Include**: `Service Token` -> select `codearena-vercel-backend`
7. Ensure Cloudflare **Bot Fight Mode / Managed Challenge** does not challenge automated requests carrying valid Service Tokens to `<RUNNER_HOSTNAME>` (configure a WAF Skip rule scoped strictly to that hostname + Service Token path if needed).

## 5. Verify Machine-to-Machine Authentication

### Step A: Confirm Public Unauthenticated Traffic Is Blocked
```bash
curl -i https://<RUNNER_HOSTNAME>/about
# Must return 302 (Access redirect) or 403 Forbidden — NEVER 200 OK
```

### Step B: Confirm Service Token + Judge0 Auth Succeeds
```bash
curl -sS -i \
  -H "CF-Access-Client-Id: <CLOUDFLARE_CLIENT_ID>" \
  -H "CF-Access-Client-Secret: <CLOUDFLARE_CLIENT_SECRET>" \
  -H "X-Auth-Token: <JUDGE0_API_KEY>" \
  https://<RUNNER_HOSTNAME>/languages
# Expected: HTTP 200 OK with JSON array of installed languages
```

### Step C: Verify From Deployed Vercel Serverless
Follow `docs/vercel-integration.md` to call `/api/code/health` from your deployed Vercel environment. Code Arena's `SelfHostedJudge0Provider` uses `redirect: 'manual'` and checks `content-type: application/json`, so any misconfigured Cloudflare Access redirect or HTML challenge is caught immediately as `CONFIGURATION_ERROR`.

## 6. Troubleshooting

- **Vercel receives `302` or HTML instead of JSON**: Cloudflare Access policy is set to `Allow` (interactive login) instead of `Service Auth`, or `CLOUDFLARE_CLIENT_ID`/`SECRET` are missing or stale.
- **Tunnel disconnects intermittently**: College firewall dropping UDP `7844`; switch `cloudflared` to `protocol: http2` (`TCP 443` only).
- **`502 Bad Gateway` from Cloudflare**: `cloudflared` is connected, but `127.0.0.1:2358` is down or bound to a different interface/port inside the VM.
