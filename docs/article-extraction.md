# Article extraction

Slate turns a saved URL into one local document: metadata, sanitized HTML, and plain text. The extraction engine lives in `src-tauri/src/extract.rs` and `src-tauri/src/extract/`. It starts with a static HTTP request, uses site-specific parsers when the static HTML has a reliable structure, and opens a hidden desktop WebView only when the page needs scripts or a bot challenge blocks the request.

All network access goes directly from the user's machine to the article source. No extraction step sends the URL or content through a third-party service.

## Pipeline overview

```mermaid
flowchart TD
    start["save_article(url)"] --> validate{"Valid HTTP or HTTPS URL and not already saved?"}
    validate -->|no| fail["Return error to UI"]
    validate -->|yes| fetch["extract::fetch: reqwest GET"]
    fetch -->|network, content type, or other HTTP error| fail
    fetch -->|HTTP 403 or 429| blockedDesktop{"Desktop build?"}
    blockedDesktop -->|no| fail
    blockedDesktop -->|yes| blockedRender["render::page: hidden WebView snapshot"]
    blockedRender --> blockedExtract["rendered_article"]
    blockedExtract -->|useful content| save["Library::save"]
    blockedExtract -->|no useful content| fail
    fetch -->|2xx HTML| article["extract::article"]
    article --> xRoute{"X article or status route?"}
    xRoute -->|yes| xEmbedded{"Embedded article payload found?"}
    xEmbedded -->|yes| xStatic["Method x"]
    xEmbedded -->|no| xFallback["Rendered fallback required for article, optional for status"]
    xRoute -->|no| substack{"Substack /p/ page?"}
    substack -->|yes| substackBody{".body.markup found?"}
    substackBody -->|yes| substackStatic["Method substack"]
    substackBody -->|no| fail
    substack -->|no| readability{"dom_smoothie returns useful content?"}
    readability -->|yes| readabilityStatic["Method readability"]
    readability -->|no| body{"Sanitized body content found?"}
    body -->|yes| bodyStatic["Method body, optional fallback when not useful"]
    body -->|no| empty["Method empty, optional rendered fallback"]
    xStatic --> save
    substackStatic --> save
    readabilityStatic --> save
    bodyStatic --> needsRender{"Needs rendered fallback?"}
    empty --> needsRender
    xFallback --> needsRender
    needsRender -->|no| save
    needsRender -->|yes on desktop| render["render::page: hidden WebView snapshot"]
    render --> renderMode{"Fallback mode"}
    renderMode -->|required| required{"X rendered body found?"}
    required -->|yes| xRendered["Method x"]
    required -->|no| fail
    renderMode -->|optional| optional{"Rendered article extracted?"}
    optional -->|yes| rendered["Method x or rendered"]
    optional -->|no| keep["Keep static result"]
    xRendered --> save
    rendered --> save
    keep --> save
    needsRender -->|yes on mobile| mobileMode{"Fallback mode"}
    mobileMode -->|required| fail
    mobileMode -->|optional| keep
```

The command in `src-tauri/src/lib.rs` validates the URL, checks for a duplicate in the library, and calls `extract::fetch`. A successful HTML response goes to `extract::article`. A blocked response can start the hidden WebView on desktop. The final `Extracted` value goes to `Library::save`.

## Static fetch and routing

`extract::client` builds a `reqwest::Client` with a 30-second request timeout, a 10-second connect timeout, a limit of five redirects, and the user agent `Mozilla/5.0 (compatible; slate/0.1; read-it-later)`. Each request asks for HTML and sends `Accept-Language: en-US,en;q=0.9`.

`extract::fetch` reads at most 10 MiB (`MAX_BODY`). It accepts `text/html` and `application/xhtml+xml`, then decodes the body with the charset from the `Content-Type` header or the document's meta charset. If neither names a supported encoding, it decodes as UTF-8.

`FetchError` keeps the user-facing message, HTTP status, and final response URL. The status and URL drive the desktop blocked-response fallback in `save_article`. Every other fetch failure keeps its existing message and stops before storage.

`extract::article` parses the page with `scraper` and reads JSON-LD metadata first. It chooses the largest text scope among `article`, `main`, `[role=main]`, and the body for metadata lookup. Content extraction then checks the X route, the Substack route, and the generic path in that order.

Generic pages call `dom_smoothie::Readability` with `keep_classes` and `strict_visibility` enabled on `sanitize::preclean` output. The result must pass `Sanitized::useful`, which requires at least 200 characters or one image. If readability fails, `body_content` sanitizes the body with `Mode::Body`. If that also fails, `extract::article` returns an empty extraction with an optional rendered fallback. A visible body result under 200 characters with no image also requests an optional rendered fallback.

## Hidden WebView rendering

`extract::render::page` is compiled only for desktop builds. It opens a hidden incognito Tauri webview with the label `render-<uuid>`, a size of 1280 by 900, no focus, no taskbar entry, and no decorations. The builder allows only safe HTTP and HTTPS navigation and denies new windows, downloads, and permission requests.

An initialization script, `READY_SCRIPT`, runs at document start in the top frame. It waits for `document.readyState` to reach `complete`, then uses content checks and a `MutationObserver` to decide when the page is ready:

- X `/article/<id>` waits for `.x-article-body` text, a loaded image inside `.x-article-body`, or structural content in `[data-article-part="body"]`.
- Other X pages wait for that X article body or at least 200 characters of page text.
- Other pages wait for at least 200 characters of text, a large image, or a settled page at load time that does not show a loading message.

The script signals readiness once. It stores the original title in `window.__slate_render_original_title__` and sets `document.title` to `__slate_render_ready__`. Rust receives the title through `on_document_title_changed`, calls `SNAPSHOT_SCRIPT`, and takes the one-shot channel sender. The snapshot script restores the original title and returns the current URL and `document.documentElement.outerHTML`.

The render channel has a 15-second timeout (`RENDER_TIMEOUT`). If readiness never fires, `snapshot_without_signal` makes one final snapshot attempt with a 2-second timeout. The window is destroyed after either path. `parse_snapshot` accepts direct JSON or a JSON-encoded string, rejects HTML over 16 MiB (`MAX_RENDERED_HTML`), and validates the snapshot URL with `safe_url`, falling back to the requested URL when needed.

Rendered extraction has three modes in `RenderedFallback`:

- `None` keeps the static result.
- `Optional` uses `from_rendered` when it produces content and keeps the static result otherwise.
- `Required` applies only to X `/article/<id>` and calls `from_x_rendered`. If the rendered page has no readable X body, extraction fails with `X did not provide readable content for this article`.

`from_rendered` parses the snapshot, tries `from_x_rendered` when the URL is an X URL, reads metadata, then runs readability or sanitized body extraction. Normal results use the `rendered` method. For an X URL, the body fallback must still pass `Sanitized::useful`, which stops a rendered login shell from becoming stored content.

`rendered_article` is the separate entry used after a static HTTP 403 or 429 response. It runs `from_rendered` and accepts only a result with at least 200 characters of text or an image in the HTML. This guard rejects Cloudflare challenge pages and other short interstitials. When the guard rejects a page, `save_article` returns the original fetch error and stores nothing.

## Site-specific decisions

### X reads embedded payloads before rendering

Static X pages are client-rendered shells, so Slate checks for an embedded article payload before opening a WebView. `x_article::body` scans script text for `kind:"Result.Ok",value:`, decodes the JSON value, matches `data.tweet_result_by_rest_id.rest_id` against the URL id, and accepts the result only when `__typename` is `ArticleEntity`.

The embedded article's `content_state` is converted to semantic HTML before sanitization. Headings map to `h2`, `h3`, and `h4`. List items group into `ol` or `ul`. Blockquotes, code blocks, dividers, images, and inline styles become allowed tags. Links and styles split on X's UTF-16 ranges, with splits kept on Rust character boundaries.

When the payload is absent, the fallback depends on the route. `/article/<id>` requires rendered extraction and fails closed, because saving the shell or a login prompt would be worse than reporting an extraction error. `/status/<id>` uses an optional fallback so ordinary status pages keep their existing behavior. Evidence is not assumed from the URL alone: a rendered X result must contain `.x-article-body` or `[data-article-part="body"]`. `from_x_rendered` takes the largest candidate by text length, sanitizes it as `Mode::Content`, and replaces the metadata title with the normalized `[data-article-part="title"]` text when that text is usable.

The embedded path avoids a browser when X includes the article JSON. The required rendered path covers current X pages that fetch the article after page load. Both paths finish in the strict sanitizer and store the method as `x`.

### Substack extracts the post body from static HTML

Substack post pages already contain the post body in static HTML. Slate recognizes a Substack page when the host is `substack.com` or a subdomain of it, or when `og:image` points at `substackcdn.com` on a custom domain. The page must also have a path that starts with `/p/`.

The parser selects the largest `.body.markup` element and sanitizes it as `Mode::Content`. Metadata is read from that element's scope. A missing or empty body fails with `Substack did not provide readable content for this post` instead of saving navigation or subscription chrome. The sanitizer also removes known subscription and newsletter widgets, which covers widgets that sit outside or inside `.body.markup`.

This route does not start a WebView. It relies on the static post body that Substack includes for public posts. Other paths on a Substack domain use the generic path.

### Medium uses the rendered fallback for blocked responses

Medium returns HTTP 403 with a Cloudflare challenge (`cf-mitigated: challenge`) to the static `reqwest` request. The article renders normally in WebKitGTK, the same engine that backs the Tauri WebView on Linux. Slate therefore treats Medium as a blocked response instead of adding a Medium-specific parser or a proxy.

On desktop, a 403 or 429 response sends the final response URL through `render::page`. The rendered DOM goes through `rendered_article`, `from_rendered`, readability, and the sanitizer, and stores with method `rendered`. The useful-content guard in `rendered_article` is what separates a real article from the Cloudflare challenge shell. If the WebView also receives a challenge, or the rendered page does not produce useful content, Slate returns the original HTTP error.

The status list is limited to 403 and 429 on purpose. A 404 page can contain readable prose, so retrying every HTTP error in a browser could store a site's error page as an article.

This choice favors a general fallback over site-specific DOM rules. The trade-off is that generic readability can keep Medium's byline, reading-time line, and author avatar in the saved content. The fallback is also desktop-only, so mobile builds still report the 403.

## Sanitizer and stored document

Every extraction path ends in `extract::sanitize`: readability output, Substack bodies, body fallback, X embedded HTML, X rendered bodies, and generic rendered pages. No path stores raw source HTML.

`Mode::Content` and `Mode::Body` share a fixed tag and attribute allowlist. Both remove scripts, styles, forms, frames, embedded media, hidden elements, and nodes with chrome classes such as `newsletter`, `subscription-widget`, `related-posts`, `comments`, and `share-buttons`. `Mode::Body` also removes `nav` and `footer`. `preclean` removes page chrome tags (`header`, `nav`, `footer`, and `aside`), hidden nodes, and chrome classes before readability parses the page. Both sanitizer modes reject DOM nesting deeper than `MAX_DOM_DEPTH`, which is 256.

Links resolve against the final page URL and allow HTTP, HTTPS, and `mailto`. Images check lazy-loading attributes and `srcset`, require HTTP or HTTPS, and reject tracking pixels, data URIs, and 1 by 1 or 2 by 2 images. Code blocks collapse to `pre` with a single `code` child and keep a `language-*` class. Unknown elements unwrap to their children so their text survives. Loose inline content in a block context wraps into paragraphs, and block edges are trimmed.

The sanitizer assigns `data-text-block="b1"`, `b2`, and later IDs to eligible visible blocks in reading order, then joins block text with blank lines to build `content_text`. Highlights and reading progress refer to these block IDs and UTF-16 offsets within each block. The React reader renders the stored sanitized HTML and derives Contents from its headings. It does not rewrite the stored HTML.

## Metadata extraction

`Metadata::read` combines JSON-LD article entities, meta tags, and visible article elements. It picks the best JSON-LD entity by matching the page URL or canonical URL, then by matching the visible headline, then by accepting an article entity without a URL. Accepted types include `Article`, `NewsArticle`, `BlogPosting`, `Report`, `ScholarlyArticle`, and `TechArticle`.

The reader fills title, description, authors, publisher, canonical URL, publish and update times, language, and tags from JSON-LD, Open Graph, Twitter meta tags, standard meta tags, and visible `h1`, byline, and `time` elements inside the selected scope. Visibility filtering ignores metadata inside nested navigation, asides, footers, and articles. `usable` rejects placeholder strings such as `Untitled`, `Loading`, `Just a moment`, and `Enable JavaScript`. Times parse from RFC 3339, RFC 2822, common date-time strings, or a date alone, and store as UTC RFC 3339. Title falls back to the hostname if no usable source exists.

## Storage and reading boundary

`Library::save` runs in a SQLite transaction and rejects duplicates by submitted URL or canonical URL. It counts words, calculates reading time as `(words * 60 + 224) / 225` seconds, and stores the sanitized HTML, plain text, metadata, and `extraction_method`. The stored `content_html` is the single content format used by the reader.

Stored methods are `x`, `substack`, `readability`, `body`, `rendered`, and `empty`.

## Failure behavior and limits

- Invalid URLs, duplicate articles, network failures, unsupported content types, bodies over 10 MiB, and HTTP errors other than 403 or 429 return an error and save nothing.
- X `/article/<id>` pages and Substack `/p/` pages fail closed when their required body is missing. They do not store login screens or navigation chrome.
- A blocked 403 or 429 response saves only when the desktop WebView produces useful content. A remaining challenge page returns the original error.
- Generic pages with no readable static content fall back to rendering, and store an `empty` article if rendering yields nothing. In the empty state, the reader shows the original link.
- Rendered fallbacks run only on desktop. Mobile builds cannot bypass script-only pages or bot challenges through a WebView.
- X extraction captures the main article body and its images. Quoted-post cards that X hydrates after the body becomes ready may be absent.
- Medium extraction uses generic readability, so its byline, reading-time line, and author avatar may remain at the top of the stored content.
- Substack extraction applies only to `/p/` paths. Other Substack pages use the generic route.
