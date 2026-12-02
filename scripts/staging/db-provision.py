"""Provision the staging PostgreSQL cluster once. An existing cluster is never overwritten."""
import csv
import hashlib
import json
import os
import secrets
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlsplit

STAGING = Path(r"C:\AleBet\staging")
CLUSTER = STAGING / "postgres"
DATA = CLUSTER / "data"
CONFIG = STAGING / "config" / "db.env"
PG = Path(r"C:\Program Files\PostgreSQL\16\bin")
DB = "platform_staging"
APP = "platform_staging_app"
ADMIN = "staging_cluster_admin"
PORT = "5445"
SOURCE = Path(r"C:\AleBet\config\production.env")


def run(args, *, env=None, stdin=None):
    proc = subprocess.run(args, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          env=env, creationflags=subprocess.CREATE_NO_WINDOW)
    if proc.returncode:
        # SQL errors can include password parameters. Never echo commands or SQL.
        raise RuntimeError(f"{Path(args[0]).name} returned {proc.returncode}")
    return proc.stdout


def main():
    prod = {}
    for line in SOURCE.read_text(encoding="utf-8-sig").splitlines():
        if line.strip() and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            prod[key.strip()] = value.strip().strip("'\u0022")
    url = urlsplit(prod["PLATFORM_DATABASE_URL"])
    if (url.hostname not in {"localhost", "127.0.0.1", "::1"} or
            (url.port or 5432) != 5432 or url.path != "/platform_prod"):
        raise RuntimeError("Unexpected production source")
    base_env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
    src_env = dict(base_env, PGCLIENTENCODING="UTF8", PGOPTIONS="-c default_transaction_read_only=on",
                   PGPASSFILE=prod["PGPASSFILE"], PGCONNECT_TIMEOUT="5")
    src = ["-w", "-h", url.hostname, "-p", "5432", "-U", unquote(url.username), "-d", "platform_prod"]
    def psql(args, statement, env):
        return run([PG / "psql.exe", "-XqAt", "-v", "ON_ERROR_STOP=1", *args], env=env,
                   stdin=(statement + "\n").encode("utf-8")).decode("utf-8").strip()

    locale = psql(src, "SELECT datcollate, datctype, pg_encoding_to_char(encoding), datlocprovider FROM pg_database WHERE datname=current_database();", src_env)
    collate, ctype, encoding, provider = locale.split("|")
    if provider != "c" or encoding != "UTF8":
        raise RuntimeError("Review the source locale before initializing staging")
    external = psql(src, "SELECT (SELECT count(*) FROM pg_foreign_server) + (SELECT count(*) FROM pg_subscription) + (SELECT count(*) FROM pg_extension WHERE extname <> 'plpgsql') + (SELECT count(*) FROM pg_roles WHERE rolname IN ('staging_cluster_admin', 'platform_staging_app'));", src_env)
    if external != "0":
        raise RuntimeError("Source has external integrations, extensions or overlapping roles")
    if CONFIG.exists() or CLUSTER.exists():
        raise RuntimeError("Staging already exists. Existing data is preserved.")
    CLUSTER.mkdir(parents=True)
    sid = next(csv.reader([run(["whoami.exe", "/user", "/fo", "csv", "/nh"]).decode("mbcs").strip()]))[1]
    run(["icacls.exe", str(CLUSTER), "/inheritance:r", "/grant:r",
         f"*{sid}:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"])
    admin_password = secrets.token_hex(32)
    app_password = secrets.token_hex(32)
    password_file = CLUSTER / "init-password.tmp"
    password_file.write_text(admin_password, encoding="ascii")
    try:
        run([PG / "initdb.exe", "-D", DATA, "-U", ADMIN, "--encoding=UTF8",
             f"--lc-collate={collate}", f"--lc-ctype={ctype}", "--locale=C",
             "--auth=scram-sha-256", "--pwfile", password_file], env=base_env)
    finally:
        password_file.unlink(missing_ok=True)
    with (DATA / "postgresql.conf").open("a", encoding="ascii") as fh:
        fh.write("\nlisten_addresses = '127.0.0.1'\nport = 5445\ncluster_name = 'alebet_staging'\n")
    admin_passfile = CLUSTER / "admin.pgpass"
    admin_passfile.write_text(f"127.0.0.1:{PORT}:*:{ADMIN}:{admin_password}\n", encoding="ascii")
    admin_env = dict(base_env, PGPASSFILE=str(admin_passfile), PGCLIENTENCODING="UTF8")
    dst_app_env = dict(base_env, PGPASSWORD=app_password, PGCLIENTENCODING="UTF8")
    admin = ["-w", "-h", "127.0.0.1", "-p", PORT, "-U", ADMIN, "-d", "postgres"]
    dst = ["-w", "-h", "127.0.0.1", "-p", PORT, "-U", APP, "-d", DB]
    # The server outlives provisioning. Its descendants must never inherit a
    # captured pipe, which would keep communicate() waiting after pg_ctl exits.
    subprocess.run(["powershell.exe", "-NoProfile", "-File", Path(__file__).with_name("db-start.ps1")],
                   env=base_env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW, check=True)
    ident = psql(admin, "SELECT current_setting('cluster_name'), inet_server_port(), current_setting('data_directory');", admin_env).split("|")
    if ident[:2] != ["alebet_staging", PORT] or Path(ident[2]).resolve() != DATA.resolve():
        raise RuntimeError("Unexpected staging database identity")
    psql(admin, f"CREATE ROLE {APP} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '{app_password}';\nCREATE DATABASE {DB} OWNER {APP};", admin_env)
    snapshot = CLUSTER / "baseline.dump"
    run([PG / "pg_dump.exe", "-Fc", *src, "-f", snapshot], env=src_env)
    run([PG / "pg_restore.exe", "--no-owner", "--no-acl", "--single-transaction", *dst, snapshot], env=dst_app_env)
    expected = run([PG / "pg_restore.exe", "--no-owner", "--no-acl", "--schema-only", "-f", "-", snapshot])
    actual = run([PG / "pg_dump.exe", "--no-owner", "--no-acl", "--schema-only", *dst], env=dst_app_env)
    def normalized_schema(raw):
        return b"\n".join(line for line in raw.splitlines()
                          if line and not line.startswith((b"--", b"\\restrict", b"\\unrestrict")))
    if normalized_schema(expected) != normalized_schema(actual):
        raise RuntimeError("Restored schema disagrees with the backup")
    tables_sql = "SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('platform','deposito','ale_bet','public') ORDER BY 1,2;"
    tables = psql(dst, tables_sql, dst_app_env).splitlines()
    # Invalidate copied sessions before handing the database to the app.
    psql(dst, 'DELETE FROM platform."Session";', dst_app_env)
    identity = psql(dst, "SELECT current_database(), current_user, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname=current_user;", dst_app_env)
    if identity != f"{DB}|{APP}|f|f|f":
        raise RuntimeError("Staging role verification failed")
    psql(dst, "BEGIN; CREATE TABLE public.staging_probe(id integer); INSERT INTO public.staging_probe VALUES (1); ROLLBACK;", dst_app_env)
    if psql(dst, "SELECT to_regclass('public.staging_probe') IS NULL;", dst_app_env) != "t":
        raise RuntimeError("Staging transaction rollback failed")
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    envfile = CLUSTER / "db.env.ready"
    dsn = f"postgresql://{APP}:{app_password}@127.0.0.1:{PORT}/{DB}"
    envfile.write_text(f"PLATFORM_DATABASE_URL={dsn}\nDATABASE_URL={dsn}\n", encoding="ascii")
    run(["icacls.exe", str(envfile), "/inheritance:r", "/grant:r", f"*{sid}:F", "*S-1-5-18:F", "*S-1-5-32-544:F"])
    envfile.rename(CONFIG)
    proof = {"createdUtc": datetime.now(timezone.utc).isoformat(), "database": DB,
             "port": int(PORT), "backupSha256": hashlib.sha256(snapshot.read_bytes()).hexdigest(),
             "schemaSha256": hashlib.sha256(normalized_schema(actual)).hexdigest(),
             "tablesIncludingPrisma": len(tables), "sessionsClearedInStaging": True,
             "independentCluster": True, "restoredTransactionVerified": True}
    (CLUSTER / "baseline.json").write_text(json.dumps(proof, indent=2), encoding="utf-8")
    print(json.dumps(proof))


if __name__ == "__main__":
    main()
