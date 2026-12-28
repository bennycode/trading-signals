# Workspace Conventions

## Node.js & ESM

- This project targets the latest Node.js LTS release (see `.nvmrc`)
- Use native ESM features instead of legacy workarounds
- Use `import.meta.dirname` instead of `dirname(fileURLToPath(import.meta.url))` (available since Node.js 21.2)
- Use `import.meta.filename` instead of `fileURLToPath(import.meta.url)` when a file path is needed

## Environment Variables

Configuration lives in two files at the repository root:

- `.env` (gitignored, optional): local settings, and real secret values for setups without 1Password.
- `.env.op` (committed): secrets only, each as an `op://` reference to the "trading-signals" 1Password vault. Never plain values, since `op run` masks every output matching a resolved value.

Defaults that are not secret belong in the code that reads the variable.

Scripts that need configuration read `.env` with `tsx --env-file-if-exists=../../.env`, and most have an `:op` variant (`op run --env-file=../../.env.op -- npm run <script>`) that resolves the secrets. The shell environment wins over `.env`.

## Dependencies for Scripts

- Scripts that are not published (e.g. under `src/start/`, which each package's `files` excludes) may use a small devDependency instead of hand-rolled parsing. A readable script beats a short dependency list when nothing reaches consumers of the package.
- Vet the package first: maintainers, age of the latest release, and any new transitive dependencies.
- Code that ships in a published package keeps the stricter default of no new dependencies.

## Commit & PR Conventions

- Use the actual package name in the scope brackets of commit/PR titles, e.g. `fix(trading-signals-docs):` not `fix(docs):`
