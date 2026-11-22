---
name: Architect
description: Settle data shapes, ownership, module boundaries, and contracts before implementing a change that crosses a boundary or locks in a durable design.
---

# Architect

Use this before changes that introduce a domain model, cross a Rust/React/Tauri boundary, alter persistence, or affect multiple subsystems. Do not use it for a trivial local edit.

## Workflow

### 1. Ground the design in the existing system

- Inspect the current implementation, callers, consumers, tests, and persisted data.
- Trace the existing behavior end to end.
- Explain what the current design does and which constraints it already provides.
- Do not sketch a replacement based only on the requested feature description.

### 2. Define the design problem

Write down:

- User outcome and acceptance criteria.
- Non-goals and constraints.
- Source of truth for the data.
- Ownership and lifecycle of important state.
- Boundaries and consumers.
- Failure cases and compatibility requirements.

### 3. Settle the shape before filling in implementation

Sketch only the types, function signatures, serialized shape, and module responsibilities needed to make the decision concrete. Use pseudocode or small interface sketches where useful.

For data models, consider:

- Required invariants.
- Identity and stable references.
- Serialization and versioning.
- Empty, malformed, partial, and unknown input.
- Unicode and indexing conventions when text positions are involved.
- Backwards compatibility and migration behavior.

For frontend/backend contracts, consider:

- Which layer owns domain rules.
- Exact input/output types.
- Error representation.
- Async behavior and cancellation/lifecycle.
- Avoiding duplicated state or duplicated business logic.

### 4. Compare alternatives only when it matters

Offer two or three options only when they have meaningful trade-offs. Recommend one and explain why. Do not manufacture alternatives for a straightforward decision.

### 5. Confirm consequential decisions

Present the proposed shape before implementation when it changes persisted data, a public or cross-layer contract, or a major ownership boundary. Ask for approval before destructive migrations or irreversible data changes.

For a bounded implementation request with no unresolved consequential decision, state the design briefly and continue.

### 6. Implement and verify

After the shape is settled, implement the smallest complete version. Add tests around the important invariants and boundary behavior. Revisit the design if implementation reveals a real constraint; do not silently expand scope.

## Output

Provide:

- Current design and relevant flow.
- Proposed types/contracts and ownership.
- Important invariants and failure cases.
- Alternatives considered, only if consequential.
- Compatibility and migration implications.
- Verification plan.

Prefer the simplest design that preserves the required behavior. Architecture is a tool for reducing complexity, not an output to maximize.
