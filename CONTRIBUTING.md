# Contributing to Slate

First off, thank you for considering contributing to Slate!

Slate is a local-first application for saving, organizing and revisiting content from across the internet. We want to make it easier for people to keep their knowledge and reading library accessible, without depending on a cloud service.

We welcome bug reports, documentation improvements, compatibility fixes, ideas and code contributions.

## Before contributing

- Check existing issues and pull requests to avoid duplicate work.
- For substantial changes or new features, open an issue first so we can discuss the approach.
- Small bug fixes and documentation improvements can be submitted directly.
- Please avoid spending significant time implementing an idea before its direction has been discussed.

## Getting started

Slate has no tagged releases yet; contributors run it from source. The React and TypeScript frontend lives in `src/`, the Tauri and Rust backend lives in `src-tauri/`, and the local UI smoke test lives in `tests/`.

### Prerequisites

- Rust stable with the `rustfmt` and `clippy` components (`rustup component add rustfmt clippy`).
- Node.js (CI uses Node 22) and pnpm. The expected pnpm version is pinned in `package.json`.
- The [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). On Linux, Tauri uses GTK 3 and WebKitGTK 4.1.
- For the local WebKit UI smoke test: Python 3 with PyGObject, GTK 3, and WebKitGTK 4.1.

For Android development, follow the Android setup instructions in [README.md](README.md#android).

### Setup and run

Install dependencies from the repository root:

```sh
pnpm install --frozen-lockfile
```

Run the desktop app in development:

```sh
pnpm exec tauri dev
```

On desktop, you can set `SLATE_DB_PATH` to a temporary SQLite database path to keep development data separate from your real library. Android uses SQLite in the app's private storage.

To build the desktop app, run:

```sh
pnpm exec tauri build
```

### Checks and tests

Run these before opening a pull request:

```sh
pnpm format         # format frontend files and sort Tailwind classes
pnpm check          # Prettier, ESLint, and TypeScript checks
pnpm check:rust     # rustfmt and clippy for src-tauri
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

`pnpm check` runs `format:check`, `lint`, and `typecheck`; run `pnpm format` first when files need formatting. `pnpm check:rust` treats formatting differences and Clippy warnings as failures.

To build the frontend bundle:

```sh
pnpm run build
```

### Local UI smoke test

The WebKit UI test drives the built frontend in an offscreen GTK/WebKit window. Build the frontend first, then run:

```sh
pnpm run build
python3 tests/workspace-webkit.py
```

The test script itself is `tests/workspace-webkit.js`, loaded by the Python runner. The test requires Python 3 with PyGObject, GTK 3, and WebKitGTK 4.1. It currently runs locally only and is not part of the GitHub Actions workflow.

### Continuous integration

`.github/workflows/ci.yml` runs two jobs on pull requests and pushes to `main`:

- frontend: `pnpm check` and `pnpm build`;
- rust: `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, and `cargo test --locked`.

Matching these checks locally before pushing will keep CI green.

## Submitting changes

1. Fork the repository.
2. Create a branch for your changes.
3. Make your changes in focused, understandable commits.
4. Run the relevant tests and checks.
5. Open a pull request against the `main` branch.

Please include the following in your pull request:

- A clear description of what changed and why.
- A link to the related issue, if applicable.
- Details of tests or checks performed.
- Screenshots or recordings for UI changes, where useful.

Keep pull requests focused. Large unrelated changes are harder to review and maintain.

## Code and design guidelines

- Follow the existing project conventions.
- Prefer simple, maintainable solutions.
- Avoid introducing unnecessary dependencies.
- Consider offline functionality and local data ownership when proposing features.
- Do not introduce mandatory cloud dependencies into core local functionality.
- Include tests for new functionality where practical.
- Preserve existing functionality unless a change has been discussed.

## Licensing and contributions

Slate is licensed under the Mozilla Public License 2.0 (MPL-2.0).

By submitting a contribution, you agree that your contribution may be distributed as part of Slate under the project's applicable license.

You retain copyright in your original contributions. Submitting a pull request does not transfer copyright ownership to the project maintainer.

Please only submit work that you have the right to contribute. Do not submit proprietary code, assets or third-party material without the necessary permissions.

Keep existing copyright and license notices intact.

## Community expectations

Be respectful, constructive and considerate when interacting with other contributors.

We expect everyone participating in the project to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Questions

Not sure where to start? Open an issue or start a discussion.

We appreciate every contribution, whether it's a line of code, a bug report, a documentation improvement or thoughtful feedback.

Thank you for helping make Slate better!
