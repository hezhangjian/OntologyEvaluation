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

## Git Commits

- Sign off every commit using `git commit -s`.
- Commit messages must follow the Conventional Commits specification.

## Package Manager

- Use `pnpm` for all JavaScript/TypeScript package operations (install, add, remove, run scripts).
