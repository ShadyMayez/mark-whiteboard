#!/usr/bin/env bash
# Prints the demo's current public URL (it changes whenever the tunnel restarts, e.g. after a reboot).
engine="$(command -v podman || command -v docker)"
url="$("$engine" logs mark-tunnel-1 2>&1 | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1)"
if [[ -n "$url" ]]; then echo "$url"; else echo "Tunnel not running. Start the demo with deploy/up.sh." >&2; exit 1; fi
