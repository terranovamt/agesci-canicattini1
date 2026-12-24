#!/bin/bash
set -Eeuo pipefail
umask 022

PORTFOLIO_ROOT="${NAS_PORTFOLIO_ROOT:-/volume1/docker/portfolio}"
REPOSITORY="${NAS_PORTFOLIO_REPOSITORY:-https://github.com/terranovamt/portfolio.git}"
BRANCH="${NAS_PORTFOLIO_BRANCH:-main}"
REPOSITORY_DIR="$PORTFOLIO_ROOT/repository.git"
SITE_DIR="$PORTFOLIO_ROOT/current"
LOCK_DIR="$PORTFOLIO_ROOT/update.lock"
LOG_FILE="$PORTFOLIO_ROOT/update.log"
STAGING=""

log() {
    printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*" | tee -a "$LOG_FILE"
}

cleanup() {
    if [ -n "$STAGING" ] && [ -d "$STAGING" ]; then
        rm -rf -- "$STAGING"
    fi
    rm -f "$LOCK_DIR/pid"
    rmdir "$LOCK_DIR" 2>/dev/null || true
}

fail() {
    log "ERRORE: $*"
    exit 1
}

mkdir -p "$PORTFOLIO_ROOT" "$SITE_DIR"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
    if [[ "$pid" =~ ^[0-9]+$ ]] && ! kill -0 "$pid" 2>/dev/null; then
        rm -f "$LOCK_DIR/pid"
        rmdir "$LOCK_DIR" 2>/dev/null || exit 0
        mkdir "$LOCK_DIR" 2>/dev/null || exit 0
    else
        echo "Sincronizzazione del portfolio gia' in corso."
        exit 0
    fi
fi
printf '%s\n' "$$" > "$LOCK_DIR/pid"
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

for command_name in git tar cp mv mktemp tee; do
    command -v "$command_name" >/dev/null 2>&1 || fail "comando richiesto non trovato: $command_name"
done

if [ ! -d "$REPOSITORY_DIR" ]; then
    STAGING="$(mktemp -d "$PORTFOLIO_ROOT/.clone.XXXXXX")"
    git clone --bare --single-branch --branch "$BRANCH" "$REPOSITORY" "$STAGING/repository.git" \
        >> "$LOG_FILE" 2>&1 || fail "clone del repository $REPOSITORY"
    mv "$STAGING/repository.git" "$REPOSITORY_DIR"
    rm -rf -- "$STAGING"
    STAGING=""
else
    git --git-dir="$REPOSITORY_DIR" fetch --no-tags origin \
        "+refs/heads/$BRANCH:refs/heads/$BRANCH" >> "$LOG_FILE" 2>&1 ||
        fail "fetch del branch $BRANCH"
fi

TARGET="$(git --git-dir="$REPOSITORY_DIR" rev-parse "refs/heads/$BRANCH")"
CURRENT="$(cat "$PORTFOLIO_ROOT/deployed.sha" 2>/dev/null || true)"
if [ "$TARGET" = "$CURRENT" ] &&
    [ -f "$SITE_DIR/index.html" ] &&
    [ -f "$SITE_DIR/style.css" ] &&
    [ -f "$SITE_DIR/favicon.svg" ]; then
    exit 0
fi

STAGING="$(mktemp -d "$PORTFOLIO_ROOT/.site.XXXXXX")"
git --git-dir="$REPOSITORY_DIR" archive "$TARGET" | tar -xf - -C "$STAGING" ||
    fail "estrazione del commit $TARGET"
for required_file in index.html style.css favicon.svg; do
    [ -f "$STAGING/$required_file" ] || fail "file richiesto mancante: $required_file"
done

cp -a "$STAGING/." "$SITE_DIR/"
printf '%s\n' "$TARGET" > "$PORTFOLIO_ROOT/deployed.sha.tmp"
mv "$PORTFOLIO_ROOT/deployed.sha.tmp" "$PORTFOLIO_ROOT/deployed.sha"
log "Portfolio aggiornato al commit $TARGET."
