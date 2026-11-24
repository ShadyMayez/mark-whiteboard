# Mark demo deployment

One machine runs the whole demo with rootless Podman (Docker also works):

| Container | Role |
| --- | --- |
| `mark-postgres-1` | Accounts (`user` table from fastapi-users) and the `tenant` table |
| `mark-gateway-1` | Sign-in / sign-up, serves the web app, starts **one private container per user**, proxies that user's `/api/*` to it |
| `mark-tenant-<id>` | One per user: the Mark backend with its own data volume (`mark-tenant-<id>-data`) holding that user's sessions, workflows and drawings. Stopped after 30 idle minutes, restarted on next sign-in |
| `mark-tunnel-1` | Cloudflare quick tunnel: the public HTTPS URL |

## First run

```bash
deploy/setup.sh /path/to/.env-with-api-keys   # writes deploy/.env (git-ignored), new secrets, copies AI/STT keys
deploy/up.sh                                  # builds images, starts everything, prints the public URL
```

Run `deploy/up.sh` again after code changes; it rebuilds and keeps every user's data.

## Settings (`deploy/.env`)

- `SIGNUP_CODE` — when set, creating an account needs this access code. Share it with the client.
- `MAX_USERS` — account cap (default 50).
- `TENANT_IDLE_MINUTES` — stop a user's container after this long without requests (default 30).

## Good to know

- The quick-tunnel URL (`*.trycloudflare.com`) changes whenever the tunnel container restarts. For a fixed address, create a named tunnel in a Cloudflare account.
- The demo is online only while this computer is on. It keeps running after logout (lingering is on: `loginctl enable-linger $USER`) and comes back after a reboot (`systemctl --user enable podman-restart.service` plus `restart: always`).
- After a reboot the link is different: run `deploy/url.sh` to print the current one.
- Voice needs HTTPS (the tunnel provides it) and microphone permission in the browser. Typing a command (the **Type** button or `/`) works everywhere.
