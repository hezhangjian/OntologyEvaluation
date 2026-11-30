# AGENTS.md

## Code Style

- All code comments must be written in English.

## Git Commits

- Sign off every commit using `git commit -s`.
- Commit messages must follow the Conventional Commits specification.

## Package Manager

- Use `pnpm` for all JavaScript/TypeScript package operations (install, add, remove, run scripts).

## Dependency Versions

- Use caret ranges with complete version numbers (e.g., `^10.0.7`) for all third-party entries in `dependencies` and `devDependencies` across the root package and workspace packages.
- Commit `pnpm-lock.yaml` and keep it in sync with dependency manifest changes.
- Use `pnpm install --frozen-lockfile` in CI and deployment.

## Workspace boundaries

- Check `git worktree list`, branch and status before editing. Continue active development on `dev`; do not merge into `main` unless explicitly requested.
- Keep temporary scripts, previews, caches and test data in the system temporary directory. Do not reset or replace existing runtime data.
- Read package READMEs and installed framework documentation before changing framework-dependent code.
