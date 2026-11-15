---
name: Review
description: Independently review a working-tree or branch diff for correctness, regressions, security, and unnecessary complexity without changing files.
---

# Code Review

Use this after implementation or when asked to review code. Default to read-only.

## Review Priorities

1. Functional bugs and incorrect assumptions.
2. Data loss, corruption, or compatibility problems.
3. Concurrency, lifecycle, resource leaks, and cancellation.
4. Security and privacy boundaries.
5. Error handling and failure recovery.
6. Missing tests or verification gaps.
7. Unnecessary complexity, duplication, and dependencies.

## Workflow

1. Establish the review scope and base revision. Include uncommitted changes when reviewing the working tree.
2. Read the full diff and enough surrounding code to understand each change.
3. Trace changed contracts to their callers and consumers.
4. Check tests and relevant runtime behavior. Run read-only checks where useful; do not modify the implementation.
5. Validate each suspected issue against the code. Avoid reporting hypothetical problems without a plausible failure path.
6. Look for missing tests and unverified behavior, but distinguish those from confirmed defects.

## Findings

For each finding, provide:

- Severity: critical, high, medium, or low.
- File and line/location.
- The concrete failure scenario.
- Why it matters to users or maintainers.
- The smallest reasonable correction.

Report findings first, ordered by severity. Do not include style preferences as bugs. If there are no significant findings, say so and list important verification gaps separately.

Do not edit files, commit, push, or create pull requests during a review unless separately requested.
