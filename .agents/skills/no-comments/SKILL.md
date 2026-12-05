---
name: no-comments
description: Audit comments in a changed area and remove noise while preserving comments that explain non-obvious intent, invariants, or required tooling directives.
---

# Comment Audit

Use this before review or when comments have accumulated during implementation. The goal is useful comments, not zero comments at any cost.

## Remove

- Comments that repeat the code literally.
- Narration of obvious control flow.
- Stale comments contradicted by the implementation.
- Commented-out code that has no active purpose.
- Redundant section labels and decorative comments.

## Keep

- The reason for a non-obvious decision.
- Invariants, ordering requirements, concurrency assumptions, and safety constraints that are not clear from the code.
- Workarounds for external behavior, with enough context to explain the constraint.
- Useful exported API documentation and meaningful TODOs with actionable context.
- License notices, generated-file markers, build tags, linter directives, test directives, and other machine-readable comments.

Never remove a comment that protects a real invariant just to make the diff look cleaner. If the comment exposes complexity that should instead be represented in code or types, propose that separately rather than silently refactoring it.

## Workflow

1. Review comments in the changed files and the nearby code they describe.
2. Classify each questionable comment as redundant, stale, useful, or required by tooling/legal constraints.
3. Remove only clearly redundant or stale comments in the task's scope.
4. Do not rewrite unrelated files or alter behavior during a comment-only pass.
5. Re-run formatting or checks if comment removal affects directives or generated code.

## Report

Briefly report what was removed and any non-obvious comments intentionally retained. If the comments are already useful, leave them alone.
