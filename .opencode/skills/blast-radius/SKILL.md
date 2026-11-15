---
name: Blast Radius
description: Determine what a seemingly local change could affect by tracing its contracts, consumers, persisted data, and runtime behavior.
---

# Blast Radius

Use this when a small diff may affect other parts of the application, especially shared types, document formats, persistence, Wails bindings, or rendering behavior.

## Workflow

1. Identify the exact changed symbols, files, and behavior.
2. Trace direct callers, consumers, serializers, deserializers, and other places that depend on the changed contract.
3. Check indirect effects across relevant boundaries: frontend/backend, persistence/reload, extraction/rendering, configuration, and tests.
4. Identify the invariants that must remain true before and after the change.
5. Find concrete evidence for each important invariant: a test, a type constraint, a runtime reproduction, or a traced code path.
6. Run the smallest relevant checks that can prove or disprove the suspected impact.
7. Separate verified safety from assumptions and areas that could not be checked.

## Questions to Consider

Use only the questions relevant to the change:

- Does a type or serialized structure have other consumers?
- Could saved user data stop loading or change meaning?
- Does a Go/Wails binding change affect React callers?
- Does extraction output change what the renderer or future highlighter receives?
- Could ordering, identity, text offsets, or Unicode handling change?
- Are errors or cancellation handled differently?
- Do existing tests exercise the affected boundary, or only an isolated helper?

## Output

Provide:

- **Changed contract:** What changed.
- **Affected paths:** Concrete callers, consumers, and persisted formats.
- **Invariants:** What must continue to hold.
- **Evidence:** Tests or runtime checks that support the conclusion.
- **Risk:** Confirmed, plausible, or unknown impacts.
- **Recommended checks:** The smallest additional checks needed.

Do not say a change is safe merely because the diff is small or the unit tests pass. Do not modify code unless the user asks you to make the identified fixes.
