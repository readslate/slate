---
name: Investigate
description: Build an evidence-based understanding of an existing feature or subsystem before changing it; read-only unless explicitly asked otherwise.
---

# Investigate

Use this when the implementation is unfamiliar, a bug is unclear, or a change may cross multiple files or layers.

## Rules

- Do not edit files during an investigation unless the user explicitly asks you to combine investigation and implementation.
- Base explanations on code, tests, configuration, and reproducible behavior. Mark assumptions clearly.
- Do not infer architecture from directory names alone.
- Prefer a direct investigation for a small question. Do not create an elaborate exploration plan for a simple function.

## Workflow

1. Clarify the question being investigated and define the relevant scope.
2. Find the entry point: UI event, Wails binding, API, command, or other caller.
3. Trace the data and control flow through the relevant frontend, backend, persistence, and external boundaries.
4. Inspect types, interfaces, state ownership, error paths, and tests.
5. Check configuration and build/test commands when relevant.
6. Run a narrow read-only reproduction or test if it helps establish behavior. Avoid commands that mutate user data.
7. Summarize the findings with concrete file paths and symbols.

## Output

Use these sections when relevant:

- **Current behavior:** What happens, in order.
- **Where it lives:** Important files, functions, types, and boundaries.
- **Data flow:** What enters, changes, persists, and gets rendered.
- **Failure cases:** What can go wrong and how errors propagate.
- **Existing guarantees:** What tests or runtime evidence actually establish.
- **Unknowns:** What could not be established.
- **Smallest sensible next step:** Only when the investigation points to one.

Do not propose a rewrite when a focused explanation or repair is sufficient.
