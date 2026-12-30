# Project Instructions

## Product

This is a small, local-first desktop reading app built with Tauri, Rust, and React.

Its purpose is to make reading saved web articles feel fast, calm, and comfortable. The product should do a few things well:

1. Save an article so it can be read later.
2. Present the article in a clean, consistent reading view.
3. Let the reader highlight and revisit important passages.

The guiding product references are the clarity and restraint of Linear and the focused reading experience of Instapaper. Use them as quality references, not as invitations to copy their feature sets.

The product is a reader, not a general-purpose bookmark manager, social network, content platform, or productivity suite. Prefer a small number of polished reading workflows over a large feature set.

## Product Boundaries

### In scope

- Saving articles from URLs.
- Extracting and presenting article content in a readable, consistent format.
- A local library of saved articles.
- Reading and, as it is implemented, highlighting and revisiting passages.
- A fast, focused desktop reading experience.

### Explicitly deferred

- RSS feed subscriptions and feed management. These may be considered later, but are not part of the current implementation scope.
- Cloud accounts, cloud storage, cross-device synchronization, and an application-operated backend.
- Social features, recommendations, sharing feeds, collaboration, and unrelated productivity features.

Do not implement deferred features as preparation for a hypothetical future. Keep current interfaces simple. Add an extension point only when a real requirement needs it.

Keyboard-centric navigation is an important UX direction, but individual shortcuts, commands, and interaction details belong in the relevant feature specification and acceptance criteria. Do not invent a shortcut system while doing unrelated work. Keep mouse, accessibility, and standard desktop interaction usable too.

## Current Baseline

Users can save articles from URLs and read them from a local SQLite library. Public Substack posts and X Articles use site-specific body extraction. They can search saved articles by title, site, or body across Library and Archive, move articles between the two collections, or permanently delete them. Library and Archive have their own list views. Opening an article switches to a dedicated reader with optional Contents and Highlights sidebars. The backend extracts readable article HTML with `dom_smoothie`, retrying pages without useful static content in a hidden desktop WebView, normalizes it through a strict sanitizer, and stores it as the single article content format. The React reader renders that sanitized HTML, derives Contents from its headings, and supports text-offset highlights across every saved article. Readers can save, revisit, and remove passage highlights; unresolved highlights remain listed as unavailable. Saved articles show reading progress and resume at the last saved position. Readers can customize article and code fonts, type size, line height, column width, and alignment. Readers can choose System, Light, or Dark appearance in Settings; System follows the operating system and explicit choices are preserved. Settings opens from the sidebar or `Ctrl+,` and provides Appearance, Keyboard, and About sections, restoring focus on close and leaving background shortcuts inactive while open. Keyboard settings let readers disable bare single-key shortcuts while retaining standard and modified shortcuts, and open the shortcut reference overlay. About shows the application version with source, issue, and license links. Readers can edit an article's title, author, site name, and published date from its details card without overwriting parsed metadata, and can reset edits to the saved values.

Update this section when the baseline materially changes.

## Architecture and Responsibilities

The intended responsibility split is:

- **Rust backend:** application/domain logic, article retrieval and extraction, conversion into the application's document representation, and local persistence.
- **React frontend:** reading presentation, navigation, selection/highlighting interactions, and other UI behavior.
- **Tauri commands:** a small, explicit interface between the Rust application and the frontend.

This is a direction, not permission to restructure the whole repository. First inspect the actual code and follow its existing shape where it is sound. Keep changes local. Do not create layers, packages, interfaces, or abstractions solely to make the architecture look more elaborate.

Keep article extraction, document representation, persistence, and rendering conceptually separate. A change to one should not require duplicating the same parsing or content-shaping logic in another layer.

## Article Document Model

The application stores a versioned, structured representation of article content. Treat the source HTML as input to extraction, not as the application's presentation model.

When working on this area:

- Inspect the current extraction and rendering path before proposing a replacement.
- Model meaningful reading structure rather than reproducing an arbitrary website DOM. Start with the structures real articles require, such as headings, paragraphs, lists, quotations, code blocks, links, and images when relevant.
- Preserve the reading order and meaningful inline formatting. Unsupported or malformed source markup should degrade gracefully instead of breaking the entire article view.
- Keep source-specific CSS, borders, layout wrappers, navigation, advertisements, and unrelated page chrome out of the reading presentation.
- Keep the document representation deterministic and serializable so saved content can be rendered consistently after the application restarts.
- Treat fetched page content as untrusted input. Prefer rendering structured text and known node types over injecting arbitrary source HTML. Any unavoidable HTML rendering must have a clearly justified and verified sanitization boundary.
- Avoid building a browser engine or attempting to support every possible HTML element. Solve observed article-reading cases and extend the model when real content requires it.

Highlights refer to saved block IDs and half-open UTF-16 offsets within each block’s own text. Preserve those references when changing the document model. Do not assume rendered DOM node offsets are a durable storage format. Any persisted text-position convention must be explicit, deterministic, and account for Unicode and frontend/backend string-index differences. Settle those details through the architect workflow before committing to a data contract.

Do not invent a final document schema from these instructions alone. Inspect the actual code and representative problematic pages, then propose the smallest model that meets the product needs.

## User Experience and Performance

- Optimize for reading, not for showing off features.
- Keep the reading surface visually quiet and prioritize typography, spacing, hierarchy, and legibility.
- Keep the application responsive. Avoid blocking the UI during article retrieval, extraction, persistence, or other slow work.
- Prefer fast, predictable interactions over animations or complex UI effects.
- Do not introduce arbitrary timers, polling, or delayed state updates to work around lifecycle or state-management problems.
- Do not add caching, background workers, virtualization, or other performance machinery without identifying a measured or concrete need.
- Keep accessibility and keyboard use in mind when implementing interactions.

Do not invent numeric performance targets. Measure before claiming that a change is faster or slower.

## Local-First and Privacy

- Saved articles and reading data belong to the user and remain on the local machine.
- Do not add accounts, remote databases, cloud storage, synchronization, analytics, telemetry, or third-party tracking.
- Network access is acceptable when needed to retrieve an article from its source or when the user explicitly requests an external action. It must not silently send the user's library, highlights, or reading activity to a remote service.
- Do not add external AI APIs or remote content-processing services to the reading path.
- Preserve existing local data. Treat data migrations and changes to persisted document formats as high-risk work: inspect existing data, explain compatibility implications, add migration tests where applicable, and obtain approval before destructive or irreversible changes.

## Database Migrations

- Before the first release, edit `001_init.sql` freely and delete the local database afterwards.
- After release, never edit a shipped migration file. Add the next numbered file (for example `002_something.sql`), list it in `MIGRATIONS`, and test upgrading a database that already contains data.

## Engineering Practices

- Read the relevant code, call sites, data structures, and tests before editing.
- Prefer the smallest complete change that satisfies the stated behavior.
- Follow established repository conventions unless there is a concrete reason to change them.
- Avoid speculative abstractions, unnecessary dependencies, premature generalization, and unrelated refactoring.
- Keep Rust, React, and Tauri contracts explicit and consistent. Do not duplicate domain rules in the frontend and backend.
- Handle errors at meaningful boundaries and preserve useful context for diagnosis.
- Keep comments sparse. Comments should explain why a non-obvious decision or invariant exists, not restate what the code does.
- Do not silently change persisted formats, public interfaces, or user-visible behavior outside the requested scope.

## Verification

Before running commands, inspect the repository's `Cargo.toml`, `package.json`, Tauri configuration, scripts, and existing CI workflows to discover the actual build and test commands. Do not guess command names or claim a check passed unless it was run successfully.

For each change:

- Add or update tests for changed behavior, especially article extraction, document conversion, serialization, and rendering boundaries where relevant.
- Run the narrowest relevant tests first, then broader checks when practical.
- Build the Rust backend and frontend when the change affects their integration.
- For reading UI changes, verify the actual application behavior when the local environment supports it; a passing unit test alone does not prove the reading experience is correct.
- Include representative ordinary articles and known problematic sources in manual or automated verification when changing extraction or rendering.
- Report checks that could not be run and why. Never describe unverified behavior as tested.

## Git and External Actions

- Do not commit, push, publish, create or merge pull requests, create releases, or deploy unless the user explicitly asks for that specific action.
- Do not discard, overwrite, or reset unrelated user changes.
- Ask before destructive commands, data deletion, irreversible migrations, or changes that could overwrite user data.
- Never expose secrets or put credentials in source files, logs, screenshots, or test fixtures.

## Working Agreement

For a small, well-understood change, make the change directly and report the result.

For a change that crosses package boundaries, changes the article content format, affects persisted data, or changes the Rust/React contract:

1. Investigate and explain the existing flow.
2. Propose the smallest design, including important types/contracts and failure cases.
3. Identify compatibility and verification requirements.
4. Pause for approval if the proposal changes persisted data, requires a migration, or makes a consequential product/architecture decision not already authorized.
5. Implement only the agreed scope and verify it.

At completion, summarize what changed, important decisions, commands/tests actually run, manual checks performed, and remaining limitations.
