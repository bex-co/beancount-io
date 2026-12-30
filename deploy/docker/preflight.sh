#!/bin/sh
#
# Stop the stack before it runs on a `change-me` placeholder from .env.example.
#
# Run by the one-shot `preflight` Compose service on every `up`; every other
# service waits for it to complete. It reads the variables Compose passes it,
# and looks, read-only, at the stack's data volumes to tell a new install from
# one that has already stored some of these values:
#
#   * New install (every PostgreSQL volume and Gitea's /data volume empty):
#     any placeholder stops the stack. Nothing is stored yet, so a new value
#     in .env is the whole fix.
#   * Existing install: a placeholder in a value the stack applies from .env on
#     every start (PREFLIGHT_ENV_ONLY) stops the stack. One it has already
#     stored in a database or in Gitea (PREFLIGHT_PERSISTED) only warns, with
#     how to rotate it where it is stored: changing .env alone would lock the
#     services out of their own data.
#
# A volume it cannot read counts as an existing install. Without a placeholder
# it prints nothing and exits 0, whatever the volumes hold. Shared verbatim by
# deploy/docker and deploy/docker-single-psql; each compose file lists its own
# variables. scripts/test_check_docker_targets.py runs it against fake volumes.
#
#   sh preflight.sh [directory]   # default /preflight: postgres/<name>, gitea

root=${1:-/preflight}

# A directory that exists, can be listed, and holds nothing.
is_empty() {
    [ -d "$1" ] || return 1
    entries=$(ls -A "$1" 2>/dev/null) || return 1
    [ -z "$entries" ]
}

new_install=yes
for dir in "$root"/postgres/*; do
    # With no volume mounted the pattern stays literal and is not a directory.
    is_empty "$dir" || new_install=no
done
is_empty "$root/gitea" || new_install=no

# The same test backend-v2 applies to its own four secrets: `change-me`
# anywhere in the value, in any case.
holds_placeholder() {
    case $1 in
        '' | [!A-Za-z_]* | *[!A-Za-z0-9_]*) return 1 ;;
    esac
    value=
    eval "value=\${$1-}"
    case $value in
        *[Cc][Hh][Aa][Nn][Gg][Ee]-[Mm][Ee]*) return 0 ;;
    esac
    return 1
}

set -f
env_only=
for name in ${PREFLIGHT_ENV_ONLY-}; do
    holds_placeholder "$name" && env_only="$env_only $name"
done
persisted=
for name in ${PREFLIGHT_PERSISTED-}; do
    holds_placeholder "$name" && persisted="$persisted $name"
done
set +f

[ -n "$env_only$persisted" ] || exit 0

# printf, not echo: dash's echo would rewrite the backslashes below.
say() {
    printf '%s\n' "$@"
}

list() {
    for name in $1; do
        say "  $name"
    done
}

how_to_replace() {
    say "Give each its own random value in .env, for example from \`openssl rand -hex 32\`, and run"
    say "\`docker compose up -d\` again."
    case " $1 " in
        *" COOKIE_SECRETS "*) say "COOKIE_SECRETS stays a JSON array: [\"<value>\"]." ;;
    esac
}

if [ "$new_install" = yes ]; then
    say "preflight: refusing to start. This is a new install, and these .env values still hold a change-me placeholder from .env.example:"
    list "$env_only $persisted"
    how_to_replace "$env_only $persisted"
    say "Nothing has been stored in the databases yet, so a new value in .env is the whole fix."
    exit 1
fi

if [ -n "$persisted" ]; then
    say "preflight: warning: these values still hold a change-me placeholder from .env.example, and this stack has"
    say "already stored them in a database or in Gitea, so a new value in .env alone would lock it out of its own data."
    say "Rotate each where it is stored (README.md, \"Replace a stored placeholder\"):"
    for name in $persisted; do
        case $name in
            FAVA_API_ADMIN_PASSWORD)
                say "  FAVA_API_ADMIN_PASSWORD, the Gitea administrator's password: change it in Gitea,"
                say "    docker compose exec -u git gitea gitea admin user change-password --username '${FAVA_API_ADMIN_USER:-beancount_admin}' \\"
                say "      --password '<new value>' --must-change-password=false"
                say "    then set FAVA_API_ADMIN_PASSWORD to the same value in .env and run docker compose up -d."
                ;;
            GITEA_DB_PASSWORD)
                say "  GITEA_DB_PASSWORD: change it in PostgreSQL,"
                say "    docker compose exec postgres-gitea psql -U '${GITEA_DB_USER:-gitea}' -d '${GITEA_DB_NAME:-gitea}' \\"
                say "      -c \"ALTER ROLE ${GITEA_DB_USER:-gitea} PASSWORD '<new value>'\""
                say "    then set GITEA_DB_PASSWORD to the same value in .env and run docker compose up -d."
                ;;
            BACKEND_DB_PASSWORD)
                say "  BACKEND_DB_PASSWORD: change it in PostgreSQL,"
                say "    docker compose exec postgres-backend psql -U '${BACKEND_DB_USER:-beancount}' -d '${BACKEND_DB_NAME:-beancount}' \\"
                say "      -c \"ALTER ROLE ${BACKEND_DB_USER:-beancount} PASSWORD '<new value>'\""
                say "    then set BACKEND_DB_PASSWORD to the same value in .env and run docker compose up -d."
                ;;
            POSTGRES_SUPERUSER_PASSWORD)
                say "  POSTGRES_SUPERUSER_PASSWORD: change it in PostgreSQL,"
                say "    docker compose exec postgres psql -U '${POSTGRES_SUPERUSER:-postgres}' -d postgres \\"
                say "      -c \"ALTER ROLE ${POSTGRES_SUPERUSER:-postgres} PASSWORD '<new value>'\""
                say "    then set POSTGRES_SUPERUSER_PASSWORD to the same value in .env and run docker compose up -d."
                ;;
            GITEA_SECRET_KEY)
                say "  GITEA_SECRET_KEY: do not change it in place. Gitea has encrypted some of the data it stores"
                say "    with this key, and a different key cannot read that data back."
                ;;
            *)
                say "  $name"
                ;;
        esac
    done
fi

if [ -n "$env_only" ]; then
    say "preflight: refusing to start. These .env values still hold a change-me placeholder from .env.example:"
    list "$env_only"
    say "The stack applies each from .env on every start, so a new value there is the whole fix."
    how_to_replace "$env_only"
    case " $env_only " in
        *" AUTH_SECRET "*)
            say "Changing AUTH_SECRET signs everyone out once and rotates the OAuth key derived from it, so the app"
            say "and MCP hosts sign in again."
            say "Plaid bank links, if configured, must be disconnected and connected again afterwards; until then they"
            say "do not sync. A bank disconnected after the change stays connected at Plaid, because removing it there"
            say "needs the old value."
            ;;
    esac
    exit 1
fi

exit 0
