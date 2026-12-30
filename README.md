<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/slate-logo-dark.svg">
    <img src="docs/assets/slate-logo.svg" alt="Slate logo" width="240">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/readslate/slate/actions/workflows/ci.yml">
    <img src="https://github.com/readslate/slate/actions/workflows/ci.yml/badge.svg" alt="CI Status">
  </a>
  <a href="https://opensource.org/licenses/MPL-2.0">
    <img src="https://img.shields.io/badge/License-MPL_2.0-brightgreen.svg" alt="License: MPL 2.0">
  </a>
</p>

A local-first, distraction-free read-it-later app.

Slate is designed around a simple idea: save articles from the web and read them later in a clean, consistent reading environment without the clutter of the original website.

> Early development, things are still rough and the extraction pipeline is actively being improved.

## Why Slate?

Reading articles on the web often means dealing with:

- ads and newsletter popups
- navigation and unrelated content
- inconsistent typography
- distracting layouts
- excessive site-specific UI

Slate fetches an article, extracts its content and metadata, and stores it locally so it can be read later in a focused environment.

## Status

Slate is currently a personal project in active development.
The basic pipeline is working:

```
URL → fetch → extract → sanitize → store → read
```

There are still plenty of edge cases in the extraction pipeline, and the UI is currently focused on getting the core reading experience working before adding more features.

## Development

Slate does not have tagged releases yet, so the desktop app is currently run and built from source.

The React UI lives in `src/` and the Tauri and Rust app lives in `src-tauri/`. Install Rust, Node.js, pnpm, and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). On Linux, Tauri uses GTK 3 and WebKitGTK 4.1. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full contributor getting started guide.

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm exec tauri dev
pnpm exec tauri build
```

Run the checks and tests:

```sh
pnpm format         # format frontend files and sort Tailwind classes
pnpm check          # Prettier, ESLint, and TypeScript checks
pnpm check:rust     # rustfmt and clippy for src-tauri
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

For the local UI smoke test, build the frontend first, then run the WebKitGTK harness:

```sh
pnpm run build
python3 tests/workspace-webkit.py
```

The UI smoke test requires Python 3 with PyGObject, GTK 3, and WebKitGTK 4.1. CI runs `pnpm check`, `pnpm build`, and the Rust fmt, clippy, and test checks; the WebKit UI test is currently local only.

Desktop Tauri stores the library database in the OS application data directory (`app_data_dir()`, for example `~/.local/share/me.talim.slate/slate.db` on Linux). Set `SLATE_DB_PATH` to a temporary database or a consistent SQLite backup when comparing builds. Android uses SQLite in the app's private storage.

### Android

After installing Android Studio, open its SDK Manager and install an Android SDK Platform, Platform-Tools, Build-Tools, Command-line Tools, and NDK (Side by side). Accept the SDK licenses when prompted. Set `JAVA_HOME` to Android Studio's bundled JDK, `ANDROID_HOME` to the SDK location shown in SDK Manager, and `NDK_HOME` to the installed version under `$ANDROID_HOME/ndk`. Add `$ANDROID_HOME/platform-tools` to `PATH`. See the [Tauri Android prerequisites](https://v2.tauri.app/start/prerequisites/#android).

Enable USB debugging on the phone, connect it, and approve the device prompt. Verify it appears as `device` in `adb devices`. From the repository root:

```sh
pnpm exec tauri android init
pnpm exec tauri android run
```

Initialize the Android project once per checkout when `src-tauri/gen/android` is absent. For live reload use `pnpm exec tauri android dev`. To produce a standalone debug APK use `pnpm exec tauri android build --debug --apk`.

To test the bundled app, save an article by URL, open it, force-stop Slate, enable airplane mode, and reopen the article. The phone starts with its own empty library.

## License

Slate is licensed under the [Mozilla Public License 2.0](LICENSE).
Third-party dependencies and bundled fonts remain under their own licenses.
