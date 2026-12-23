# Beancount.io CLI

Rules for `cli/` (`bea`) that its checks do not enforce. `make check-changed` gates every change here; the whole suite (`make check-all`) runs on a schedule and before a release.

- Task verbs stay top-level: a local verb that gains a remote capability grows an option and never moves under `bea cloud` (`bea ask` is the precedent).
- New Beancount-dependent behavior is a `bea_engine` command answering one JSON envelope (`src/bea_engine/README.md`), called through `cli.engine.launch.helper_json`; use `run_engine_argv`/`run_native` when upstream should own the streams and exit status.
- AI SDKs (`openai`, `pydantic_ai`) stay frontend-only: `src/bea_engine` and `src/fava` never import them.
