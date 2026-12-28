// Path params that hold one name each are encoded as one URL segment, so a
// `/`, `..`, `?` or `#` in a value stays inside that segment and cannot
// address another Gitea route. `filepath` is left as sent: callers encode it
// per segment (`toSafeRepoUrlPath`), and encoding it again would turn a
// nested path's `/` into `%2F`.
const ENCODED_PATH_PARAMS = [
  "owner",
  "repo",
  "repoName",
  "collaborator",
  "username",
  "org",
  "target",
];

module.exports = {
  hooks: {
    onInsertPathParam: (name) =>
      ENCODED_PATH_PARAMS.includes(name) ? `encodeURIComponent(${name})` : name,
  },
};
