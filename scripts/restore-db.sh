#!/usr/bin/env bash
#
# restore-db.sh - Restore a PostgreSQL dump from S3 to a target database.
#
# Part of issue #1473: Document and automate database backup and restore procedures.
#
# Usage:
#   restore-db.sh <s3-dump-uri> [target-database-url]
#   restore-db.sh --s3-bucket <bucket> --s3-key <key> [--target-db <name|url>]
#   restore-db.sh --s3-uri <s3-dump-uri> [--target-db <name|url>]
#
# Arguments:
#   <s3-dump-uri>          S3 URI of the dump, e.g. s3://my-bucket/backups/db.dump
#                          Supported formats:
#                            - custom-format dumps (.dump, .backup, .tar) -> pg_restore
#                            - plain SQL dumps (.sql)                     -> psql
#   [target-database-url]  PostgreSQL connection URL to restore into.
#                          Defaults to the DATABASE_URL environment variable.
#
# Environment:
#   DATABASE_URL           Target PostgreSQL connection URL (if not passed as arg).
#   AWS_REGION             Optional AWS region for the S3 download.
#   AWS_PROFILE            Optional AWS profile for the S3 download.
#   RESTORE_WORK_DIR      Optional working directory for the temporary download.
#                          Defaults to a mktemp -d directory.
#   KEEP_DUMP              If set to "1", keep the downloaded dump file on exit.
#
# Exit codes:
#   0  Restore completed successfully.
#   1  Invalid usage or missing arguments.
#   2  Missing required tooling (aws, pg_restore/psql, psql for validation).
#   3  Failed to download the dump from S3.
#   4  Failed to validate connectivity to the target database.
#   5  Restore failed.
#
set -euo pipefail

SCRIPT_NAME="$(basename "$0")"

usage() {
  cat <<EOF
Usage: ${SCRIPT_NAME} <s3-dump-uri> [target-database-url]
       ${SCRIPT_NAME} --s3-bucket <bucket> --s3-key <key> [--target-db <name|url>]
       ${SCRIPT_NAME} --s3-uri <s3-dump-uri> [--target-db <name|url>]

Restore a PostgreSQL dump from S3 to a target database.

Arguments:
  <s3-dump-uri>          S3 URI of the dump (e.g. s3://bucket/path/db.dump).
                         Custom-format dumps (.dump, .backup, .tar) are restored
                         with pg_restore; plain SQL dumps (.sql) with psql.
  [target-database-url]  PostgreSQL connection URL to restore into.
                         Defaults to the DATABASE_URL environment variable.

Options:
  --s3-uri <uri>         Same as the positional <s3-dump-uri>.
  --s3-bucket <bucket>   S3 bucket holding the dump (use with --s3-key).
  --s3-key <key>         Object key of the dump inside --s3-bucket.
  --target-db <db>       Target database: a postgres:// URL, or a bare database
                         name combined with PGHOST/PGPORT/PGUSER/PGPASSWORD.
  --target-host <host>   Sets PGHOST for a bare --target-db name.
  --target-port <port>   Sets PGPORT for a bare --target-db name.
  --target-user <user>   Sets PGUSER for a bare --target-db name.
                         The password is never accepted as an option: use
                         PGPASSWORD or a .pgpass file.

Environment:
  DATABASE_URL           Target PostgreSQL connection URL (if not passed as arg).
  AWS_REGION             Optional AWS region for the S3 download.
  AWS_PROFILE            Optional AWS profile for the S3 download.
  RESTORE_WORK_DIR      Optional working directory for the temporary download.
  KEEP_DUMP              Set to "1" to keep the downloaded dump file on exit.

Examples:
  ${SCRIPT_NAME} s3://my-bucket/backups/prod-2024-01-01.dump
  ${SCRIPT_NAME} s3://my-bucket/backups/prod-2024-01-01.sql postgres://user:pass@host:5432/db
  ${SCRIPT_NAME} --s3-bucket my-bucket --s3-key backups/latest.dump --target-db restore_test

Exit codes:
  0 success, 1 usage error, 2 missing tooling, 3 download failure,
  4 connectivity failure, 5 restore failure.
EOF
}

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >&2
}

die() {
  local code="$1"
  shift
  log "ERROR: $*"
  exit "${code}"
}

# --- Argument parsing -------------------------------------------------------
#
# Two calling conventions are supported:
#   1. Positional (original):  restore-db.sh <s3-dump-uri> [target-database-url]
#   2. Flags (used by CI):     restore-db.sh --s3-bucket B --s3-key K [--target-db DB]
#                              restore-db.sh --s3-uri s3://B/K [--target-db DB]
#
# --target-db accepts either a full postgres:// URL or a bare database name.
# A bare name is passed to libpq as "dbname=<name>", so connection details come
# from the standard PG* environment variables (PGHOST, PGPORT, PGUSER, PGPASSWORD).

S3_URI=""
S3_BUCKET=""
S3_KEY=""
TARGET_DB=""
POSITIONAL=()

require_value() {
  if [[ $# -lt 2 || -z "${2:-}" || "${2:-}" == --* ]]; then
    usage >&2
    die 1 "option $1 requires a value"
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --s3-uri)
      require_value "$@"; S3_URI="$2"; shift 2 ;;
    --s3-uri=*)
      S3_URI="${1#*=}"; shift ;;
    --s3-bucket)
      require_value "$@"; S3_BUCKET="$2"; shift 2 ;;
    --s3-bucket=*)
      S3_BUCKET="${1#*=}"; shift ;;
    --s3-key)
      require_value "$@"; S3_KEY="$2"; shift 2 ;;
    --s3-key=*)
      S3_KEY="${1#*=}"; shift ;;
    --target-db)
      require_value "$@"; TARGET_DB="$2"; shift 2 ;;
    --target-db=*)
      TARGET_DB="${1#*=}"; shift ;;
    --target-host)
      require_value "$@"; export PGHOST="$2"; shift 2 ;;
    --target-host=*)
      export PGHOST="${1#*=}"; shift ;;
    --target-port)
      require_value "$@"; export PGPORT="$2"; shift 2 ;;
    --target-port=*)
      export PGPORT="${1#*=}"; shift ;;
    --target-user)
      require_value "$@"; export PGUSER="$2"; shift 2 ;;
    --target-user=*)
      export PGUSER="${1#*=}"; shift ;;
    --)
      shift; POSITIONAL+=("$@"); break ;;
    -*)
      usage >&2
      die 1 "unknown option: $1"
      ;;
    *)
      POSITIONAL+=("$1"); shift ;;
  esac
done

if [[ ${#POSITIONAL[@]} -gt 2 ]]; then
  usage >&2
  die 1 "too many positional arguments"
fi

if [[ -z "${S3_URI}" && ${#POSITIONAL[@]} -ge 1 ]]; then
  S3_URI="${POSITIONAL[0]}"
fi
if [[ -z "${TARGET_DB}" && ${#POSITIONAL[@]} -ge 2 ]]; then
  TARGET_DB="${POSITIONAL[1]}"
fi

if [[ -z "${S3_URI}" && ( -n "${S3_BUCKET}" || -n "${S3_KEY}" ) ]]; then
  [[ -n "${S3_BUCKET}" ]] || die 1 "--s3-key given without --s3-bucket (is the S3_BACKUP_BUCKET secret set?)"
  [[ -n "${S3_KEY}" ]] || die 1 "--s3-bucket given without --s3-key (is the S3_BACKUP_KEY secret set?)"
  S3_URI="s3://${S3_BUCKET#s3://}/${S3_KEY#/}"
fi

if [[ -n "${TARGET_DB}" ]]; then
  if [[ "${TARGET_DB}" == *://* ]]; then
    TARGET_DB_URL="${TARGET_DB}"
  else
    # libpq conninfo string: psql/pg_restore pick up PGHOST, PGPORT, PGUSER
    # and PGPASSWORD from the environment, so no credentials are embedded.
    TARGET_DB_URL="dbname=${TARGET_DB}"
  fi
else
  TARGET_DB_URL="${DATABASE_URL:-}"
fi

if [[ -z "${S3_URI}" ]]; then
  usage >&2
  die 1 "missing S3 dump URI (pass <s3-dump-uri>, --s3-uri, or --s3-bucket/--s3-key)"
fi

if [[ "${S3_URI}" != s3://* ]]; then
  die 1 "S3 dump URI must start with s3:// (got: ${S3_URI})"
fi

if [[ -z "${TARGET_DB_URL}" ]]; then
  die 1 "no target database URL provided (pass as argument or set DATABASE_URL)"
fi

# --- Tooling checks ---------------------------------------------------------

command -v aws >/dev/null 2>&1 || die 2 "'aws' CLI not found in PATH"
command -v psql >/dev/null 2>&1 || die 2 "'psql' not found in PATH"

# --- Determine dump format --------------------------------------------------

DUMP_BASENAME="$(basename "${S3_URI}")"
DUMP_EXT="${DUMP_BASENAME##*.}"
DUMP_EXT_LOWER="$(printf '%s' "${DUMP_EXT}" | tr '[:upper:]' '[:lower:]')"

case "${DUMP_EXT_LOWER}" in
  sql)
    RESTORE_FORMAT="plain"
    ;;
  dump|backup|tar)
    RESTORE_FORMAT="custom"
    ;;
  *)
    # Default to custom format; pg_restore can usually detect the format.
    log "WARNING: unrecognized dump extension '${DUMP_EXT}', assuming custom format"
    RESTORE_FORMAT="custom"
    ;;
esac

if [[ "${RESTORE_FORMAT}" == "custom" ]]; then
  command -v pg_restore >/dev/null 2>&1 || die 2 "'pg_restore' not found in PATH (required for custom-format dumps)"
fi

# --- Prepare working directory ---------------------------------------------

if [[ -n "${RESTORE_WORK_DIR:-}" ]]; then
  mkdir -p "${RESTORE_WORK_DIR}"
  WORK_DIR="${RESTORE_WORK_DIR}"
  CLEANUP_WORK_DIR=0
else
  WORK_DIR="$(mktemp -d)"
  CLEANUP_WORK_DIR=1
fi

DUMP_PATH="${WORK_DIR}/${DUMP_BASENAME}"

cleanup() {
  if [[ "${KEEP_DUMP:-0}" != "1" && -f "${DUMP_PATH}" ]]; then
    rm -f "${DUMP_PATH}"
  fi
  if [[ "${CLEANUP_WORK_DIR}" == "1" && -d "${WORK_DIR}" ]]; then
    rm -rf "${WORK_DIR}"
  fi
}
trap cleanup EXIT

# --- Download dump from S3 --------------------------------------------------

AWS_ARGS=()
if [[ -n "${AWS_REGION:-}" ]]; then
  AWS_ARGS+=(--region "${AWS_REGION}")
fi
if [[ -n "${AWS_PROFILE:-}" ]]; then
  AWS_ARGS+=(--profile "${AWS_PROFILE}")
fi

log "Downloading dump from ${S3_URI} to ${DUMP_PATH}"
if ! aws "${AWS_ARGS[@]}" s3 cp "${S3_URI}" "${DUMP_PATH}"; then
  die 3 "failed to download dump from ${S3_URI}"
fi

if [[ ! -s "${DUMP_PATH}" ]]; then
  die 3 "downloaded dump is empty or missing: ${DUMP_PATH}"
fi

log "Downloaded $(wc -c < "${DUMP_PATH}" | tr -d ' ') bytes"

# --- Validate connectivity to target database ------------------------------

log "Validating connectivity to target database"
if ! psql "${TARGET_DB_URL}" -v ON_ERROR_STOP=1 -tAc "SELECT 1;" >/dev/null; then
  die 4 "could not connect to target database"
fi

# --- Restore -----------------------------------------------------------------

log "Restoring (${RESTORE_FORMAT} format) into target database"

if [[ "${RESTORE_FORMAT}" == "custom" ]]; then
  # --clean drops objects before recreating them; --no-owner and
  # --no-privileges avoid failures when roles/owners differ in the target.
  if ! pg_restore \
      --clean \
      --if-exists \
      --no-owner \
      --no-privileges \
      --dbname="${TARGET_DB_URL}" \
      "${DUMP_PATH}"; then
    die 5 "pg_restore failed"
  fi
else
  # Plain SQL: run through psql. Use ON_ERROR_STOP so failures are surfaced.
  if ! psql "${TARGET_DB_URL}" -v ON_ERROR_STOP=1 -f "${DUMP_PATH}"; then
    die 5 "psql restore failed"
  fi
fi

# --- Post-restore validation ------------------------------------------------

log "Validating restored database"
if ! psql "${TARGET_DB_URL}" -v ON_ERROR_STOP=1 -tAc "SELECT 1;" >/dev/null; then
  die 5 "post-restore validation failed"
fi

log "Restore completed successfully"
exit 0