---
name: ship-feature
description: Implement a bounded product feature from its expected behavior through code, tests, and verification without expanding scope.
---

# Ship Feature

Use this when implementing a user-visible feature or a meaningful change in behavior.

## Workflow

1. **Understand the request.** Restate the intended user behavior and observable acceptance criteria. Identify what is explicitly out of scope.
2. **Inspect before editing.** Read the relevant implementation, call sites, data structures, tests, and project instructions. Trace the current behavior rather than guessing from filenames.
3. **Choose the smallest design.** Reuse existing patterns. Identify the files and boundaries that need to change. Do not introduce a new abstraction or dependency unless the existing design cannot meet the requirement cleanly.
4. **Plan proportionately.** For a small local change, proceed without a lengthy plan. For a cross-layer or multi-file change, present a concise plan and key decisions first. Pause for approval when the change alters persisted data, a public contract, or an unresolved product decision.
5. **Implement in coherent steps.** Keep the diff focused. Do not mix unrelated cleanup or speculative improvements into the feature.
6. **Verify.** Add or update tests, run the narrowest relevant checks, then run broader checks when appropriate. For UI behavior, use the application when possible.
7. **Review the result.** Inspect the complete diff for accidental edits, missing error paths, unnecessary complexity, and untested behavior.

## Completion Report

Report:

- User-visible behavior implemented.
- Important design decisions.
- Tests and commands actually run, with outcomes.
- Manual verification performed.
- Known limitations or checks not run.

Do not commit, push, publish, or deploy unless explicitly requested.
