# AGENTS.md

## Project Overview

This repository is a pnpm monorepo organized into:

- `openapi/` - REST API OpenAPI specification.
- `packages/api/` - Shared TypeScript API types and typed fetch client (`@ontology-evaluation/api`).
- `portal/` - React + Vite frontend workspace (`@ontology-evaluation/portal`, dev port `15051`).
- `server/` - Fastify backend workspace (`@ontology-evaluation/server`, dev port `15052`).

## Code Style

- All code comments must be written in English.
- Split code into focused modules with clear single ownership rather than accumulating unrelated logic in one file.
- When refactoring or migrating features, align with the target architecture cleanly instead of keeping redundant code.

## Database

- Use singular `snake_case` nouns for table names (e.g., `dataset`, `platform`, `system_setting`) and `snake_case` for column names.
- Order columns logically: primary key first, domain and foreign-key columns in the middle, and audit/lifecycle timestamps (`created_at`, `updated_at`, `deleted_at`) last.
- Split temporal column names orthogonally by physical semantics (do not use bare `*_time` for instants or durations):
  - Instants: `<past_participle>_at` (e.g., `created_at`, `updated_at`, `deleted_at`, `finished_at`) or `expires_at` for future deadlines.
  - Calendar dates: `*_date` (`YYYY-MM-DD`).
  - Durations: explicit unit suffixes (`*_ms`, `*_seconds`, `*_days`).
  - Wall-clock time of day: `*_time_of_day` (`HH:MM:SS`) paired with an explicit IANA `timezone` column.
- Store all `*_at` instants in UTC at millisecond precision; in SQLite, use fixed-width UTC ISO-8601 strings (`YYYY-MM-DDTHH:mm:ss.sssZ`, i.e., `new Date().toISOString()`) so string comparison and B-Tree index order strictly match chronological order.
- Prefix non-unique secondary indexes with `idx_` and unique indexes with `uni_`, followed by the singular table name and indexed column names in key order (`idx_<table_name>_<col1>[_<col2>...]`, `uni_<table_name>_<col1>[_<col2>...]`) so index names remain globally unique across schemas and database engines.
- Always end `ORDER BY` in paginated queries with a unique tie-breaker column and explicit direction on each column (e.g., `ORDER BY updated_at DESC, id DESC`).

## Git Commits

- Sign off every commit using `git commit -s`.
- Commit messages must follow the Conventional Commits specification.

## Package Manager

- Use `pnpm` for all JavaScript/TypeScript package operations (install, add, remove, run scripts).
