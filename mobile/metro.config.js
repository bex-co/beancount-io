const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Every checkout shares $TMPDIR/metro-cache, and Metro keys a transform by the
// project-relative path and file contents only. A "use dom" component's output
// embeds its absolute path, so another worktree's cached copy points the
// WebView at that worktree and the DOM bundle fails to resolve. Keying the
// cache by this checkout keeps worktrees apart.
config.cacheVersion = `${config.cacheVersion}:${__dirname}`;

module.exports = config;
