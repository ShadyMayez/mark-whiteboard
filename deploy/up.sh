#!/usr/bin/env bash
# Builds the images, starts the stack and prints the public URL.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/.."
engine="$(command -v podman || command -v docker)"
[[ -f "$here/.env" ]] || { echo "Run deploy/setup.sh first." >&2; exit 1; }
set -a; source "$here/.env"; set +a
"$engine" build -t localhost/mark-tenant:latest -f "$root/deploy/tenant.Dockerfile" "$root"
"$engine" compose -f "$here/compose.yaml" --env-file "$here/.env" up -d --build
# Recreate idle tenant containers so they pick up the new image on next login.
for c in $("$engine" ps -a --filter label=mark.tenant=true --format '{{.Names}}'); do "$engine" rm -f "$c" >/dev/null; done
echo "Waiting for the public URL…"
for _ in $(seq 1 60); do
  url="$("$engine" logs mark-tunnel-1 2>&1 | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)"
  [[ -n "$url" ]] && { echo "Mark is live at: $url"; exit 0; }
  sleep 2
done
echo "Tunnel URL not found yet; check: $engine logs mark-tunnel-1" >&2
