# Gitea feature

Gitea API reads, commits, pull requests, the activity feed, and the smart-HTTP and SSH git proxies.

- HTTP and SSH pushes enforce one rule set: ref, path and command rules live in `api/git-proxy-handler.ts` (which `ssh/` imports) and who may push and the limit verdicts (directives, a push's bytes) in `policy/`; transport files only frame bytes.
- The SSH proxy runs only with both `SSH_PROXY_ENABLED` and `SSH_PROXY_HOST_KEY`; the host key must be Gitea's existing key, or clients get a host-key-changed warning.
- The activity feed keeps no per-user state; reading position lives in the dashboard's local storage.
