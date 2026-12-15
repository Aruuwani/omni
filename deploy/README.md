# Deploying

Server: a container (no systemd, read-only root; only /opt /srv /var /etc /usr /home are writable).
Processes run under `pm2` as the unprivileged `omni` user. Postgres 16 and Caddy are unpacked binaries under `/opt`/`/usr/local`.

## Files
| File | Role |
|---|---|
| `Caddyfile` | Proxy settings. The public edge (nginx on the host) owns 80/443 and forwards `54-146-122-43.sslip.io` to container **:8080**; Caddy listens there, redirects `X-Forwarded-Proto: http` to HTTPS, proxies to the app on `127.0.0.1:3000`. |
| `ecosystem.config.cjs` | `pm2` apps (`omni`, `caddy`). Launches `node` directly because `server.js` only listens when it is the entrypoint. Secrets come from `/etc/omni/app.env` (never in the repo). |
| `bootstrap-db.sh` | One-time Postgres: roles `omni_migrate` (DDL, used only for migrations) and `omni_app` (DML only, the app's login). |
| `omni-release` | Server-side release step, installed root-owned at `/usr/local/bin/omni-release`. |

## Release
1. Start the **release** workflow by hand with a full commit SHA on `main`. It refuses unless the commit is on `main`, came from a merged PR, and CI (`test`) passed on that exact commit; one release at a time; read-only permissions. It builds and tests the commit and publishes `omni-<sha>.tgz` + checksum.
2. Last hop (run by a person; Actions cannot reach the server):
   ```
   gh run download <run-id> -n omni-<sha> && sha256sum -c omni-<sha>.tgz.sha256
   ssh <server> "sudo /usr/local/bin/omni-release release <sha>" < omni-<sha>.tgz
   ```
   `omni-release` unpacks to `releases/<sha>`, runs the tests, applies Prisma migrations with the **migration role** (when `prisma/schema.prisma` exists), switches `current`, restarts, then smoke-tests (unknown identity -> 401, booking -> 201). A failed test or migration stops **before** the switch; a failed smoke test switches back to the previous release.

## Roll back
Releases are immutable directories. Re-run `omni-release` with the previous SHA (same gate and tests), or by hand:
`ln -sfn /srv/omni/releases/<previous-sha> /srv/omni/current && pm2 restart omni`.

## Database: undo vs fix forward
Safe to roll back with the code (old code still works): adding a table, adding a nullable column or one with a default, adding an index.
**Fix forward, do not undo:** dropped or renamed columns/tables, narrowed types, NOT NULL without a default, destructive backfills, and any rows the new version wrote that the old one cannot read. Ship changes expand/contract: add first, remove in a later release.
