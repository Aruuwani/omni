#!/usr/bin/env bash
# One-time, idempotent Postgres bootstrap (no systemd, no Docker).
# Creates: OS users omnipg/omni, cluster in /var/lib/omni-pg, database omni,
# role omni_migrate (owns schema, DDL) and omni_app (DML only, no DDL).
# Passwords are generated here and written ONLY to root-owned env files under
# /etc/omni; they are never printed.
set -euo pipefail

R=/opt/pgroot
BIN=$R/usr/lib/postgresql/16/bin
export LD_LIBRARY_PATH=$R/usr/lib/x86_64-linux-gnu
DATA=/var/lib/omni-pg
SOCK=/tmp/omni-pg
PGRUN=(sudo -u omnipg env LD_LIBRARY_PATH="$LD_LIBRARY_PATH")

id omnipg >/dev/null 2>&1 || useradd -r -M -d "$DATA" -s /usr/sbin/nologin omnipg
id omni   >/dev/null 2>&1 || useradd -r -M -d /srv/omni -s /usr/sbin/nologin omni
install -d -m 0750 -o root -g omni /etc/omni
install -d -m 0755 -o omni -g omni /var/log/omni /srv/omni
install -d -m 0700 -o omnipg -g omnipg "$DATA" "$SOCK"
touch /var/log/omni/pg.log && chown omnipg /var/log/omni/pg.log

if [ ! -f "$DATA/PG_VERSION" ]; then
  "${PGRUN[@]}" "$BIN/initdb" -D "$DATA" -U omnipg --auth-local=peer --auth-host=scram-sha-256 -E UTF8 --locale=C.UTF-8 >/dev/null
  cat >> "$DATA/postgresql.conf" <<CONF
listen_addresses = '127.0.0.1'
unix_socket_directories = '$SOCK'
jit = off
password_encryption = scram-sha-256
CONF
fi

if ! "${PGRUN[@]}" "$BIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then
  "${PGRUN[@]}" "$BIN/pg_ctl" -D "$DATA" -l /var/log/omni/pg.log -w start >/dev/null
fi

psql_admin() { "${PGRUN[@]}" "$BIN/psql" -h "$SOCK" -U omnipg -d "${1:-postgres}" -v ON_ERROR_STOP=1 -q; }

if [ ! -f /etc/omni/app.env ]; then
  # Env files are written FIRST, so a failure later can be re-run without
  # losing the passwords the roles were given.
  MPW=$(openssl rand -hex 24); APW=$(openssl rand -hex 24)
  umask 077
  printf 'DATABASE_URL=postgresql://omni_migrate:%s@127.0.0.1:5432/omni\n' "$MPW" > /etc/omni/migrate.env
  printf 'DATABASE_URL=postgresql://omni_app:%s@127.0.0.1:5432/omni\nPORT=3000\n' "$APW" > /etc/omni/app.env
  chown root:root /etc/omni/migrate.env; chmod 0600 /etc/omni/migrate.env
  chown root:omni /etc/omni/app.env;     chmod 0640 /etc/omni/app.env
  # create-or-alter, so a half-finished earlier run is repaired, not fatal
  psql_admin postgres <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'omni_migrate') THEN
    CREATE ROLE omni_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'omni_app') THEN
    CREATE ROLE omni_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END \$\$;
ALTER ROLE omni_migrate PASSWORD '$MPW';
ALTER ROLE omni_app     PASSWORD '$APW';
SELECT 'CREATE DATABASE omni OWNER omni_migrate' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'omni')\gexec
REVOKE ALL ON DATABASE omni FROM PUBLIC;
GRANT CONNECT ON DATABASE omni TO omni_app;
SQL
  psql_admin omni <<SQL
ALTER SCHEMA public OWNER TO omni_migrate;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO omni_app;
ALTER DEFAULT PRIVILEGES FOR ROLE omni_migrate IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO omni_app;
ALTER DEFAULT PRIVILEGES FOR ROLE omni_migrate IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO omni_app;
SQL
  unset MPW APW
fi
echo "postgres: up, roles/database ready"
