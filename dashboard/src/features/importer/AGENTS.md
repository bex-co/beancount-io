# Importer

Rules for the CSV/file import wizard that its tests cannot check.

- AI parsing spends the account's AI tokens: never fall back to it silently; the reader opts in at the `ai-offer` stage.
