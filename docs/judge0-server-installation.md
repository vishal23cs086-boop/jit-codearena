# Judge0 Server Installation Guide (College Dell Blade Server)

> **College IT Approval Gate**: Obtain formal approval from the college IT infrastructure team before provisioning the VM, modifying kernel/cgroup parameters, installing Docker, or configuring outbound firewall rules.

## 1. Prerequisites (Do Not Assume Specs)

Before deploying, obtain and record the actual VM specifications from college IT:
- Linux distribution and kernel version (Ubuntu 22.04/24.04 LTS or Debian 12 recommended)
- Allocated vCPU count, total RAM, and SSD/NVMe disk space
- Confirmation of nested virtualization / `privileged: true` Docker container support
- Confirmation of cgroup mode (`stat -fc %T /sys/fs/cgroup`)

### Cgroup & Isolate Compatibility Check

Judge0 uses [Isolate](https://github.com/ioi/isolate) for OS-level sandboxing.
- Official Judge0 CE `1.13.x` builds rely on cgroup v1 (`cgroupfs`). If the Linux host defaults to cgroup v2 (`cgroup2fs`), Isolate may fail to initialize inside containers unless you either:
  1. Enable cgroup v1 hierarchy (requires IT-approved GRUB parameter `systemd.unified_cgroup_hierarchy=0` and VM reboot), **or**
  2. Use a Judge0 release/Isolate build verified to support cgroup v2 on your kernel.
- Test Isolate initialization immediately after startup rather than assuming compatibility.

## 2. Install Docker Engine & Compose v2

On the authorized Linux VM (with college IT permission):

```bash
# Verify Docker & Compose v2 availability
docker --version
docker compose version
```

If Docker is not yet installed, follow the official Docker Engine repository installation for your Linux distribution (`https://docs.docker.com/engine/install/`).

## 3. Configure Judge0 Templates

Repository templates live under `infra/judge0/`:
- `infra/judge0/docker-compose.yml`
- `infra/judge0/judge0.conf.example`
- `infra/judge0/.env.example`

On the VM:

```bash
cd /opt/codearena/infra/judge0
cp .env.example .env
cp judge0.conf.example judge0.conf
chmod 600 .env
```

### Required Secret Generation

Edit `.env` and replace all placeholder values:

```bash
# Generate AUTHN_TOKEN (shared later with Vercel as JUDGE0_API_KEY)
openssl rand -hex 32

# Generate strong PostgreSQL and Redis passwords
openssl rand -hex 24
openssl rand -hex 24
```

### Selecting Judge0 CE vs. Extra CE

In `.env`, set `JUDGE0_IMAGE` to the verified upstream image tag from `https://github.com/judge0/judge0/releases`:
- Standard CE: `judge0/judge0:1.13.1`
- Extra CE (additional compilers/versions): verify exact Extra CE tag on upstream releases before pulling.

### Resource Sizing

Start conservatively (`COUNT=2` in `.env`) and adjust `COUNT`, `JUDGE0_WORKERS_MEM_LIMIT`, `POSTGRES_MEM_LIMIT`, and `REDIS_MEM_LIMIT` **only after** verifying actual VM CPU/RAM and running progressive load tests (`docs/load-testing.md`).

## 4. Start and Verify Locally (Loopback Only)

```bash
docker compose up -d
docker compose ps
docker compose logs --tail=100 server workers
```

Verify Judge0 responds on loopback (`127.0.0.1` only; port `2358` is intentionally unreachable from outside the VM):

```bash
# Confirm unauthenticated request is rejected
curl -i http://127.0.0.1:2358/about

# Confirm authenticated /about and /languages succeed
curl -sS -H "X-Auth-Token: <AUTHN_TOKEN>" http://127.0.0.1:2358/about
curl -sS -H "X-Auth-Token: <AUTHN_TOKEN>" http://127.0.0.1:2358/languages
```

Verify a test submission executes with `enable_network: false`:

```bash
curl -sS -X POST "http://127.0.0.1:2358/submissions?base64_encoded=false&wait=true" \
  -H "Content-Type: application/json" \
  -H "X-Auth-Token: <AUTHN_TOKEN>" \
  -d '{"source_code":"print(6*7)","language_id":<VERIFIED_PYTHON_ID>}'
```

## 5. Backup & Recovery

- **PostgreSQL & Redis Persistence**: Configured via named Docker volumes `postgres-data` and `redis-data` in `infra/judge0/docker-compose.yml`.
- **Backup**: Schedule periodic `pg_dump` backups if execution logs in Judge0's internal DB must be retained; note that Code Arena's authoritative assessment grades, student answers, and submission records live in **Turso**, not Judge0.
- **Recovery**: Because Judge0 is stateless relative to Code Arena grades, rebuilding the Judge0 containers (`docker compose up -d --force-recreate`) restores execution capacity without losing student exam scores.

## 6. Troubleshooting

| Symptom | Likely Cause | Action |
| :--- | :--- | :--- |
| Workers exit with `isolate` / cgroup error | cgroup v2 incompatibility or missing `privileged: true` | Check `stat -fc %T /sys/fs/cgroup` and `docker compose logs workers` |
| `401 Unauthorized` on `/about` | Missing/mismatched `AUTHN_TOKEN` | Verify `.env` `AUTHN_TOKEN` matches `X-Auth-Token` header |
| `server` unhealthy | DB or Redis still initializing or password mismatch | Inspect `docker compose ps` and `docker compose logs db redis server` |
