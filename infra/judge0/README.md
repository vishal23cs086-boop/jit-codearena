# Judge0 CE / Extra CE Infrastructure Templates

Templates for deploying a self-hosted Judge0 execution engine on an authorized Linux VM on the college Dell Blade Server.

> **Do not deploy or tune worker counts until college IT confirms the VM hardware specifications (vCPU, RAM, disk IOPS, kernel/cgroups) and approves firewall/tunnel rules.**

## Files in this Directory

- `docker-compose.yml` — Judge0 `server`, `workers`, `db` (PostgreSQL 16), and `redis` (Redis 7) with persistent volumes (`postgres-data`, `redis-data`), health checks, `unless-stopped` restart policy, and loopback-only binding (`127.0.0.1:2358`).
- `judge0.conf.example` — Sandbox and Isolate resource ceilings (`ENABLE_NETWORK=false`, CPU/wall time, memory, stack, file size, process/thread limits).
- `.env.example` — Placeholder environment variables (`JUDGE0_IMAGE`, `COUNT`, `AUTHN_TOKEN`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, container memory/PID limits).

## Linux, Docker, Isolate & Cgroup Prerequisites

1. **Linux Host**: Authorized Ubuntu 22.04/24.04 LTS or Debian 12 VM on the Dell Blade Server.
2. **Docker & Compose v2**: Docker Engine with `docker compose` plugin.
3. **Cgroup & Isolate Requirement**:
   - Judge0 uses [Isolate](https://github.com/ioi/isolate) inside `privileged: true` containers.
   - Verify whether the VM runs cgroup v1 or cgroup v2 (`stat -fc %T /sys/fs/cgroup`).
   - Judge0 1.13.x releases often require cgroup v1 (`systemd.unified_cgroup_hierarchy=0` in GRUB on Ubuntu 22.04+/Debian 12) unless running an Isolate/Judge0 build with full cgroup v2 support. **Coordinate kernel/GRUB changes with college IT before rebooting any VM.**
4. **No Public Port Exposure**:
   - `docker-compose.yml` binds port `2358` strictly to `127.0.0.1`.
   - Do not open port `2358`, `5432`, or `6379` on the college firewall.
   - Connect Vercel exclusively via `cloudflared` (see `../cloudflare/README.md`).

## Setup Steps (After College IT Approval)

1. Copy templates:
   ```bash
   cp .env.example .env
   cp judge0.conf.example judge0.conf
   chmod 600 .env
   ```
2. Replace all `REPLACE_WITH_*` placeholders in `.env` with freshly generated secrets (`openssl rand -hex 32`).
3. Verify the target Judge0 image tag (`CE` vs `Extra CE`) against https://github.com/judge0/judge0/releases.
4. Start services:
   ```bash
   docker compose up -d
   docker compose ps
   ```
5. Verify local health and available languages (loopback only):
   ```bash
   curl -sS -H "X-Auth-Token: <AUTHN_TOKEN>" http://127.0.0.1:2358/about
   curl -sS -H "X-Auth-Token: <AUTHN_TOKEN>" http://127.0.0.1:2358/languages
   ```
