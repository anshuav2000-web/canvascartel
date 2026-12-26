# SSH Tunnel to Staging PostgreSQL — Restricted-key setup (v2, owner-corrected)

Security model: dedicated **non-root** user `tunnelstg`, login shell `/bin/false`
(no interactive shell possible), key restricted to **local TCP forwarding
(client `-L`) to the staging Postgres container IP:5432 only** via the per-key
option **`permitopen="<PG_CONTAINER_IP>:5432"`** (correct option for `-L`:
sshd checks the *destination* the client asks to open; `permitlisten` would be
for server-side `-R` binds and is wrong here), no PTY/agent/X11.
Private key exists only on the owner's Windows PC
(`~\.ssh\id_ed25519_cc_staging`, fingerprint
`SHA256:v4qGLTw2rlE7phU3DoaOPUPsIoET+vKRihzXAAqR/tQ`). No public Postgres port.

> Execution is step-by-step with agent guidance. Nothing here has been executed
> on the server yet. Do not paste secret values (passwords/keys) in chat;
> container internal IP also stays local (env file / server only).

## Step 1 — On the server (as root): identify container, create user, VERIFY forwarding compatibility
```bash
# 1a. Find the NEW staging stack's Postgres container + its Docker IP
docker ps --format '{{.ID}} {{.Names}} {{.Image}}' | grep -i postgres
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' <CONTAINER_ID>
#    ^ note the IP shown; keep it local (needed in steps 2 and env file)

# 1b. Confirm a no-login shell path exists, then create the dedicated user
ls -l /bin/false /usr/sbin/nologin   # pick the one that exists AND is executable
id tunnelstg || useradd -m -s /bin/false tunnelstg   # use the verified path from above
id tunnelstg
```

### Step 1c — Compatibility checks (read-only; do NOT assume -L works with a false shell)
Port forwarding (`-L`) uses direct-tcpip channels that do **not** exec the user's
shell, so `/bin/false` + `ssh -N -L` is a standard restricted-tunnel pattern —
but server policy can still block it. Verify BEFORE installing the key:
```bash
# Effective sshd config (forwarding-relevant lines)
sshd -T | grep -Ei 'allowtcpforwarding|disableforwarding|permitopen|permittty|allowagentforwarding|allowx11forwarding|usepam'
# Raw config (incl. any Match blocks / drop-ins that -T may fold in)
grep -RhiE '^\s*(AllowTcpForwarding|DisableForwarding|PermitOpen)' /etc/ssh/sshd_config /etc/ssh/sshd_config.d/ 2>/dev/null
# PAM shell restriction (if pam_shells is in the session stack, a shell absent
# from /etc/shells can be rejected BEFORE forwarding is even considered)
grep -Rhi 'pam_shells' /etc/pam.d/sshd 2>/dev/null; grep -E 'false|nologin' /etc/shells
# Config syntax sanity (does not restart anything)
sshd -t && echo SSHD_CONFIG_OK
```
Compatibility criteria to proceed:
- `AllowTcpForwarding` = `yes` or `local` (NOT `no`), and `DisableForwarding` ≠ `yes`.
- No global `PermitOpen` that excludes `<PG_CONTAINER_IP>:5432`.
- Chosen no-login shell exists, is executable, and (if `pam_shells` present) is listed in `/etc/shells` — if not listed and pam_shells enforced, STOP and report (remedies exist but need separate approval; do not edit sshd/PAM configs ad-hoc).
- `sshd -t` passes.
If `AllowTcpForwarding no` / `DisableForwarding yes`: **STOP** — tunneling is
impossible without an sshd_config change, which requires separate explicit
approval (Coolify-managed server; lockout risk). Note: `sshd -T` without `-C`
shows defaults/global values; per-connection `Match` blocks are evaluated with
the real client address at connect time — final proof is the Step 6 live tests.
Stop and report if: multiple postgres containers (identify staging one carefully —
production is Supabase Cloud, so the server should have exactly one Supabase stack),
neither no-login shell exists, or any criterion above fails.

## Step 2 — On the server: install the restricted key
Replace `<PG_CONTAINER_IP>` with the IP from Step 1 (typed only on the server):
```bash
mkdir -p /home/tunnelstg/.ssh
cat > /home/tunnelstg/.ssh/authorized_keys <<'EOF'
no-pty,no-agent-forwarding,no-X11-forwarding,no-touch-required,port-forwarding,permitopen="<PG_CONTAINER_IP>:5432" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP+nOfFYeNn7s+M3vyurfpBe4QRJmAX9/X8ptNzO0m+m canvascartel-staging-tunnel
EOF
chown -R tunnelstg:tunnelstg /home/tunnelstg/.ssh
chmod 700 /home/tunnelstg/.ssh
chmod 600 /home/tunnelstg/.ssh/authorized_keys
```
Notes: per-key `permitopen` limits local-forwarding destinations for this key only —
other containers/services are unreachable with it. User shell `/bin/false` blocks
interactive/command sessions regardless of key options. No `sshd_config` edit
needed (avoids lockout risk on a Coolify-managed server).

## Step 3 — On this PC: verify host fingerprint BEFORE first connect
On server: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`
On PC: `ssh-keyscan -t ed25519 <SERVER_HOST> 2>$null | ssh-keygen -lf -`
Fingerprints must match exactly before accepting the host key.

## Step 4 — On this PC: fill `.env.staging.db.local`
`STAGING_SSH_HOST`, `STAGING_SSH_PORT`, `STAGING_PG_CONTAINER_IP` (Step 1 IP),
`STAGING_DB_PASSWORD` = staging `POSTGRES_PASSWORD` (Coolify staging stack env).
`STAGING_SSH_USER=tunnelstg` pre-filled. No service-role key in this file.

## Step 5 — Start tunnel (agent after owner "done", or owner-run window)
```powershell
ssh -N -L 127.0.0.1:15432:<PG_CONTAINER_IP>:5432 -i "$env:USERPROFILE\.ssh\id_ed25519_cc_staging" -p <SSH_PORT> -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$env:USERPROFILE\.ssh\known_hosts_cc_staging" -o AgentForwarding=no -o ForwardX11=no tunnelstg@<SERVER_HOST>
```
Loopback bind only on this PC. Separate known-hosts file for the tunnel endpoint.

## Step 6 — Verify tunnel works but shell does not (acceptance tests)
Positive:
- `Test-NetConnection 127.0.0.1 -Port 15432` → TcpTestSucceeded while tunnel runs.
- `psql` via tunnel: `select version(), current_database(), inet_server_addr();`
  → `inet_server_addr()` MUST equal the staging container IP; public schema empty (fresh) — else STOP.
Negative (must all fail):
- Interactive: `ssh -i <key> tunnelstg@<host>` → connection closes immediately, no prompt.
- Command exec: `ssh -i <key> tunnelstg@<host> hostname` → fails/no output.
- PTY: `ssh -tt -i <key> tunnelstg@<host>` → PTY allocation denied/closed.
- Other destination: second forward `-L 127.0.0.1:15433:<PG_IP>:22` with same key →
  channel failure (`administratively prohibited` in `ssh -v` output) — permitopen proof.
- Agent/X11 flags (`-A`/`-X`) have no effect (no session exists to attach to).

## Stop conditions
Fingerprint mismatch · pubkey auth rejected · container IP unreachable from server
host · `inet_server_addr()` mismatch · non-empty public schema (wrong database) ·
Step-1c compatibility criteria unmet → stop, report, do not proceed to inventory queries.
