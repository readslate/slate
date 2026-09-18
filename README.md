# Slate

A local-first, distraction-free read-it-later app for developers.

Slate is designed around a simple idea: save technical articles from the web and read them later in a clean, consistent reading environment without the clutter of the original website.

> Early development — things are still rough and the extraction pipeline is actively being improved.

## Why Slate?

Reading technical articles on the web often means dealing with:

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
