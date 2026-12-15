# Aometry ops diagnosis: aometry.finneh.xyz returns 502

Diagnosis date: 2026-12-16 (Australia/Melbourne). This document records command
evidence gathered from the repository and from read only checks. No deployment
was performed as part of this diagnosis.

## Summary

The failing link is the step from the Cloudflare edge to the origin
application. The edge is reachable and TLS is valid, but no Aometry container
is running on the host and nothing listens on the published host port 3001.
This matches the recorded Exp 5 container absence. The repository port
wiring, start command and status endpoint path are internally consistent, so
no repo side port or start defect explains the current 502 once a container
is running. Three repo side problems do block or hide a redeploy, and this
change fixes the two that are safe to fix in compose: an externally managed
network precondition, and the absence of any healthcheck. The third problem,
a required `.env` file that the README Docker steps never mention creating,
is documented below with the exact precondition step.

## Evidence

### Public host

Command:

```bash
curl -sS -o body.txt -w "HTTP %{http_code}\n" https://aometry.finneh.xyz/
curl -sSI https://aometry.finneh.xyz/
```

Result on 2026-12-15 at 15:37:49 UTC:

- HTTP 502, body `error code: 502` (16 bytes).
- Headers include `server: cloudflare` and `cf-ray: a6a688255cd3e6ea-MEL`.
- Verbose TLS output shows a valid certificate for `CN=finneh.xyz` issued by
  Google Trust Services, expiring 2027-02-03.

Interpretation: Cloudflare answered, the certificate is valid, and the
failure happened after the edge tried to reach the origin. A 502 from
Cloudflare with this shape means the origin service was unreachable or did
not respond as a working HTTP service.

### Origin host check (read only)

Checks run on the Finneh host tools available in this environment:

```bash
docker ps -a --filter "name=aometry"
ss -ltn | grep 3001
curl -sS -m 3 http://127.0.0.1:3001/api/status
```

Results:

- `docker ps -a --filter "name=aometry"` returned no containers.
- No listener was present on host port 3001. Port 3000 was occupied by an
  unrelated service, which is expected: compose maps host 3001 to container
  3000.
- The local curl failed with connection refused and HTTP code 000.

Interpretation: the application is absent on the host, not merely returning
an application error. A running container with a broken page would still
accept the local connection.

### Repository wiring check

Port and start wiring reviewed from repo files:

- `docker-compose.yml` publishes `3001:3000` and sets `WEBUI_PORT=3000` in
  the container environment.
- `Dockerfile` exposes 3000 and runs `npm start`.
- `package.json` start script runs `node dist/src/index.js`.
- `tsconfig.json` sets `rootDir` to the repo root and `outDir` to `dist`, so
  `dist/src/index.js` is the correct compiled entry point for
  `src/index.ts`.
- `src/index.ts` starts the setup wizard on port 3000 when required env
  values are missing, otherwise starts the bot and then the admin web server
  on `WEBUI_PORT`.
- `src/web/server.ts` binds all interfaces by default and defines the public
  `GET /api/status` endpoint. In admin mode the root path `/` has no route
  and returns 404.

No defect was found in this chain. The chain also explains the failure
mode: the admin web server starts only after `bot.start()` resolves.
Discord login failure is caught inside `Bot.start()` and logged, so the web
server still starts after a bad token. Failures earlier in `bot.start()`,
such as database connection setup or event loading, would reject before any
web server listens, and `restart: unless-stopped` would loop the container
with nothing answering. Nothing in the repo referenced `/api/status` for
health purposes: there was no healthcheck in `docker-compose.yml` or the
`Dockerfile`.

A search of the repo for `finneh.xyz`, proxy and tunnel terms found only the
dashboard references in the README and the `ALLOWED_ORIGINS` default in
`.env.example` and `src/web/setupServer.ts`. No reverse proxy or tunnel
configuration lives in this repository, so the Cloudflare to host link
itself cannot be verified from repo evidence. The host side checks above are
the evidence for that link.

### Test and CI evidence

- `npm test` exits 1 with `Error: no test specified`. The repository has no
  test suite and no test files.
- GitHub Actions evidence: the last push runs for the CI workflow and the
  Docker Image CI workflow both completed with success on 2026-07-01. That
  is build evidence from CI, not local evidence.

### Redeploy blockers proven in the repo

Blocker 1, missing `.env` hard failure. On a fresh checkout:

```bash
docker compose config
```

fails with exit 1 and the message `env file .../.env not found`. The compose
file lists `.env` under `env_file`, and also bind mounts `./.env` to
`/usr/src/app/.env`. The README Docker steps say to run
`docker compose up -d --build` directly and never mention creating `.env`
first, even though the first run setup wizard can only be reached after
compose starts. The file must exist before `up` runs.

Blocker 2, external network precondition. The compose file declared network
`docker_default` with `external: true`. Compose will not create that network,
so `docker compose up` fails on any host where a network with that name does
not already exist. The README contains no network creation step. The current
Finneh host already has a `docker_default` network, so this precondition did
not cause the present outage. It does make a redeploy on a fresh host fail
before any container starts.

Blocker 3, no health signal. With no healthcheck in compose or the
`Dockerfile`, a container that is up but not listening (for example stuck or
looping before the admin server starts) looks the same as a healthy
container in `docker compose ps`. The only signal is the public Cloudflare
502. Docker Compose also warned that the top level `version` attribute is
obsolete.

One documentation mismatch was also noted and left for a separate cleanup:
the README Docker section gives the setup wizard URL as
`http://localhost:3000`, but compose publishes the wizard on host port 3001.
The redeploy steps below use 3001.

## Failing link

Cloudflare edge to origin application, because the origin application is
absent: no `aometry` container exists on the host and nothing listens on
host port 3001. Repo defects 1 to 3 above block a naive redeploy or hide
its failure state, but they are not the proximate cause of the current 502.
Restoring service requires starting the container on the host, which is an
operator action on live infrastructure and is out of scope for this change.

## Repair landed in this change

Files changed: `docker-compose.yml` and this document.

1. Network self provisioning. The `docker_default` network is now declared
   with `name: docker_default` and no `external: true` flag, so Compose
   creates it when absent and reuses the existing network with that name
   when present. The network name is unchanged, so any host side proxy that
   already attaches to `docker_default` keeps working.
2. Healthcheck. The service now health checks
   `http://127.0.0.1:${WEBUI_PORT:-3000}/api/status`, falling back to the
   root path `/` so the first run setup wizard also reports healthy while
   waiting for configuration. Settings: interval 30s, timeout 5s, retries 3,
   start period 60s. The start period covers slow database connection setup
   and Discord login before the admin server starts listening.
3. Removed the obsolete top level `version` attribute, which removes the
   Compose warning recorded above.

The required `.env` behaviour was deliberately not weakened. Making
`env_file` optional while keeping the single file bind mount of `./.env`
would make Docker create `.env` as a directory on the host when the file is
missing, and the setup wizard writes to `/usr/src/app/.env`, which would
then fail. Failing fast with a clear compose error, plus the explicit
precondition step below, is the deterministic behaviour.

## Deterministic redeploy steps for the host operator

These steps were not run as part of this change. Run them on the Finneh
host in the Aometry checkout after this change reaches the branch the host
deploys from.

1. Create the env file before starting anything. Reuse the existing `.env`
   if the instance is already configured. For a fresh instance, either copy
   the example and replace every placeholder value
   (`cp .env.example .env`, then edit `BOT_TOKEN`, `DEV_ID` and `API_KEY`),
   or create an empty file (`touch .env`) to use the setup wizard on first
   run. Note that the example placeholders count as present values, so an
   unedited copy starts the bot path with a placeholder token instead of
   the wizard.
2. Start the service: `docker compose up -d --build`.
3. Wait for health: `docker compose ps`. The service should report
   `(healthy)` after the 60s start period once it is listening.
4. Check locally on the host:
   `curl -fsS http://127.0.0.1:3001/api/status`. Expect a JSON body with
   `"status": "online"` in bot mode, or the setup wizard at
   `http://127.0.0.1:3001/` in first run mode.
5. Wizard path only: open `http://HOST:3001/`, complete the wizard, copy the
   generated API key, then run `docker compose restart` and repeat steps 3
   and 4.
6. Check the public host:
   `curl -fsS https://aometry.finneh.xyz/api/status`. Expect the same JSON
   body rather than a 502. Judge health by `/api/status`, not by `/`: in bot
   mode the root path returns 404 by design, and a 404 from the origin is
   passed through by Cloudflare rather than reported as a 502.
7. If the public check still returns 502 while the local check passes,
   inspect the host side proxy or tunnel configuration, which is not in
   this repository. Confirm it forwards to `127.0.0.1:3001` (or to container
   `aometry` port 3000 on the `docker_default` network), then read
   `docker compose logs aometry`.

## Verification performed for this fix

- `docker compose config` in the worktree, with an empty `.env` created for
  the check and removed afterwards: exit 0, renders the healthcheck with a
  normalised start period of `1m0s`, renders network `docker_default` by
  name with no `external` flag, and prints no obsolete version warning.
- `docker compose config --quiet`: exit 0.
- `docker compose config` with no `.env` present: exit 1 with the same
  env file not found error as before the change, confirming the documented
  precondition still applies.
- Dash punctuation gate run on `docker-compose.yml` and this document
  before commit.

## What was not run, and why

- No Docker build. Disk space on `/home` was between about 1.3G and 2.1G
  free during this cycle, so image layers and a containerised `npm ci` were
  skipped by design. Static compose validation was used instead.
- No `npm ci`, no local TypeScript build and no lint run, for the same disk
  reason and because the repository has no test suite to run. Build health
  rests on the last successful CI push runs recorded above.
- The healthcheck command was not executed inside a built image. It uses
  busybox `wget`, which ships in the `node:20-alpine` runtime image, and the
  rendered compose output was validated instead.
- No redeploy was attempted. Starting the container on the live host is an
  operator decision outside this task, and no paid infrastructure is
  involved in the steps above.

## Residual notes

- Follow up candidate beyond this bounded repair: start the admin web
  server before Discord login completes, so a bot side failure can never
  leave the container with nothing listening. The healthcheck added here
  makes that state visible instead of silent.
- The root path `/` in bot mode returns 404. Any external uptime check
  should target `/api/status`.
- This diagnosis does not change the commercial position recorded for the
  managed hosting offer. It only makes the existing zero spend redeploy
  path deterministic and observable.
