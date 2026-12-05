---
name: tdd
description: Fix a bug or add bounded behavior test-first when a reliable local test can demonstrate the expected behavior.
---

# Test-Driven Development

Use this for regressions and behavior with a clear, reasonably cheap test path. Do not force TDD onto visual details or behavior that cannot be meaningfully tested with the available harness.

## Workflow

1. **Find the behavior boundary.** Inspect the code path and identify the narrowest layer where the expected behavior can be asserted.
2. **Write the failing test first.** Make the test describe externally meaningful behavior, not private implementation details.
3. **Run it and verify the failure.** Confirm it fails because the expected behavior is missing or incorrect. If it fails to compile, cannot reach its fixture, or fails for an unrelated reason, fix the test setup before changing product code.
4. **Make the smallest fix.** Do not add unrelated refactors or generalized machinery to satisfy one case.
5. **Run the test again.** Confirm it passes for the intended reason.
6. **Test nearby boundaries.** Add relevant edge cases, such as empty input, malformed input, duplicate input, cancellation, persistence/reload, or error paths. Choose cases that match the changed behavior rather than adding a generic test checklist to every task.
7. **Run broader checks.** Run the relevant package suite and integration/build checks when practical.

## When a test-first path is not practical

Explain why a reliable automated test is unavailable. Use the best available alternative: a small reproduction, focused manual verification, fixture-based check, or a proportionate test harness. Do not invent a brittle test merely to claim TDD compliance.

## Completion Report

State which test was added first, the initial failing result, the final passing result, broader checks run, and anything that remains unverified. Never claim a test passed unless you ran it.
