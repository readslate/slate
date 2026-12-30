use dom_smoothie::{Config, Readability};
use encoding_rs::{Encoding, UTF_8};
use reqwest::{header::CONTENT_TYPE, StatusCode};
use scraper::{ElementRef, Html, Selector};
use std::time::Duration;
use url::Url;

pub(crate) mod metadata;
#[cfg(desktop)]
pub(crate) mod render;
mod sanitize;
mod x_article;
use metadata::Metadata;
use sanitize::{Mode, Sanitized};

const MAX_BODY: usize = 10 << 20;
pub(super) const MAX_DOM_DEPTH: usize = 256;

const X_ARTICLE_UNAVAILABLE: &str = "X did not provide readable content for this article";

#[derive(Clone, Copy, PartialEq, Eq)]
enum RenderedFallback {
    None,
    Optional,
    Required,
}

pub struct Extracted {
    pub metadata: Metadata,
    pub html: String,
    pub text: String,
    pub extraction_method: String,
    rendered_fallback: RenderedFallback,
}

pub struct FetchError {
    message: String,
    status: Option<StatusCode>,
    url: Option<Url>,
}

impl FetchError {
    fn other(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            status: None,
            url: None,
        }
    }

    fn status(status: StatusCode, url: Url) -> Self {
        Self {
            message: format!("Unexpected HTTP status: {status}"),
            status: Some(status),
            url: Some(url),
        }
    }

    pub(crate) fn allows_rendered_fallback(&self) -> bool {
        matches!(
            self.status,
            Some(StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS)
        )
    }

    pub(crate) fn url(&self) -> Option<&Url> {
        self.url.as_ref()
    }
}

impl From<FetchError> for String {
    fn from(error: FetchError) -> Self {
        error.message
    }
}

impl Extracted {
    pub(crate) fn needs_rendered_fallback(&self) -> bool {
        self.rendered_fallback != RenderedFallback::None
    }
}

pub(crate) struct RenderedPage {
    pub html: String,
    pub url: Url,
}

pub fn client() -> reqwest::Result<reqwest::Client> {
    let builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (compatible; slate/0.1; read-it-later)");
    // Android uses bundled roots because the platform verifier needs Java initialization.
    #[cfg(target_os = "android")]
    let builder = builder.tls_certs_only(
        webpki_root_certs::TLS_SERVER_ROOT_CERTS
            .iter()
            .map(|cert| reqwest::Certificate::from_der(cert.as_ref()))
            .collect::<reqwest::Result<Vec<_>>>()?,
    );
    builder.build()
}

pub async fn fetch(client: &reqwest::Client, url: Url) -> Result<(String, Url), FetchError> {
    let mut response = client
        .get(url)
        .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|error| FetchError::other(format!("Fetch article: {error}")))?;
    let final_url = response.url().clone();
    if !response.status().is_success() {
        return Err(FetchError::status(response.status(), final_url));
    }
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| FetchError::other("Response did not identify an HTML content type"))?;
    validate_content_type(content_type).map_err(FetchError::other)?;
    let charset = content_type_charset(content_type).map(str::to_owned);
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| FetchError::other(format!("Read article: {error}")))?
    {
        if bytes.len() + chunk.len() > MAX_BODY {
            return Err(FetchError::other("Article is too large"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((decode_html(&bytes, charset.as_deref()), final_url))
}

fn validate_content_type(content_type: &str) -> Result<&str, String> {
    let media_type = content_type.split(';').next().unwrap_or_default().trim();
    if media_type.eq_ignore_ascii_case("text/html")
        || media_type.eq_ignore_ascii_case("application/xhtml+xml")
    {
        Ok(media_type)
    } else if media_type.is_empty() {
        Err("Response did not identify an HTML content type".into())
    } else {
        Err(format!("Unsupported content type: {media_type}"))
    }
}

fn content_type_charset(content_type: &str) -> Option<&str> {
    content_type.split(';').skip(1).find_map(|parameter| {
        let (name, value) = parameter.split_once('=')?;
        name.trim()
            .eq_ignore_ascii_case("charset")
            .then(|| value.trim().trim_matches(['"', '\'']))
            .filter(|value| !value.is_empty())
    })
}

fn decode_html(bytes: &[u8], charset: Option<&str>) -> String {
    let meta = meta_charset(bytes);
    let declared = charset
        .filter(|label| !label.is_empty())
        .or(meta.as_deref());
    let encoding = declared
        .and_then(|label| Encoding::for_label(label.as_bytes()))
        .unwrap_or(UTF_8);
    let (text, _, _) = encoding.decode(bytes);
    text.into_owned()
}

fn meta_charset(bytes: &[u8]) -> Option<String> {
    let prefix = &bytes[..bytes.len().min(4096)];
    let lower = prefix
        .iter()
        .map(u8::to_ascii_lowercase)
        .collect::<Vec<_>>();
    let needle = b"charset";
    let mut offset = 0;
    while let Some(position) = lower[offset..]
        .windows(needle.len())
        .position(|window| window == needle)
    {
        let mut cursor = offset + position + needle.len();
        while cursor < lower.len() && lower[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if lower.get(cursor) == Some(&b'=') {
            cursor += 1;
            while cursor < lower.len() && lower[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
            let quote = lower
                .get(cursor)
                .copied()
                .filter(|byte| matches!(byte, b'"' | b'\''));
            if quote.is_some() {
                cursor += 1;
            }
            let start = cursor;
            while cursor < lower.len() {
                let byte = lower[cursor];
                if quote.is_some_and(|quote| byte == quote)
                    || byte.is_ascii_whitespace()
                    || matches!(byte, b';' | b'>' | b'/')
                {
                    break;
                }
                cursor += 1;
            }
            if cursor > start {
                return String::from_utf8(lower[start..cursor].to_vec()).ok();
            }
        }
        offset += position + needle.len();
    }
    None
}

pub fn article(source: &str, base: &Url) -> Result<Extracted, String> {
    let page = Html::parse_document(source);
    let structured = Metadata::structured(&page);
    let scope = dominant_scope(&page);
    let host = base.host_str().unwrap_or_default();

    if let Some((kind, id)) = x_route(base) {
        if let Some(html) = x_article::body(&page, id) {
            let content = sanitize::html(&html, base, Mode::Content)
                .filter(Sanitized::visible)
                .ok_or(X_ARTICLE_UNAVAILABLE)?;
            let metadata = Metadata::read(&page, scope, base, &structured);
            return Ok(extracted(metadata, content, "x"));
        }
        let metadata = Metadata::read(&page, scope, base, &structured);
        let rendered_fallback = if kind == "article" {
            RenderedFallback::Required
        } else {
            RenderedFallback::Optional
        };
        return Ok(fallback(metadata, rendered_fallback));
    }

    let substack = host == "substack.com"
        || host.ends_with(".substack.com")
        || page
            .select(&select("meta[property='og:image']"))
            .filter_map(|meta| meta.attr("content"))
            .filter_map(|image| Url::parse(image).ok())
            .any(|image| image.host_str() == Some("substackcdn.com"));
    if substack && base.path().starts_with("/p/") {
        let root = page
            .select(&select(".body.markup"))
            .max_by_key(|element| element.text().collect::<String>().len())
            .ok_or("Substack did not provide readable content for this post")?;
        let content = sanitize::element(root, base, Mode::Content)
            .filter(Sanitized::visible)
            .ok_or("Substack did not provide readable content for this post")?;
        let metadata = Metadata::read(&page, root, base, &structured);
        return Ok(extracted(metadata, content, "substack"));
    }

    let metadata = Metadata::read(&page, scope, base, &structured);
    if let Some(content) = readability(source, base) {
        return Ok(extracted(metadata, content, "readability"));
    }
    if let Some(content) = body_content(&page, base) {
        return Ok(extracted(metadata, content, "body"));
    }
    Ok(empty(metadata))
}

pub(crate) fn rendered_fallback(
    initial: Extracted,
    rendered: Option<&RenderedPage>,
) -> Result<Extracted, String> {
    match initial.rendered_fallback {
        RenderedFallback::None => Ok(initial),
        RenderedFallback::Optional => Ok(rendered
            .and_then(|page| from_rendered(&page.html, &page.url))
            .unwrap_or(initial)),
        RenderedFallback::Required => {
            let page = rendered.ok_or(X_ARTICLE_UNAVAILABLE)?;
            let document = Html::parse_document(&page.html);
            from_x_rendered(&document, &page.url).ok_or_else(|| X_ARTICLE_UNAVAILABLE.into())
        }
    }
}

pub(crate) fn rendered_article(page: &RenderedPage) -> Option<Extracted> {
    from_rendered(&page.html, &page.url).filter(|extracted| {
        extracted.text.chars().count() >= 200 || extracted.html.contains("<img")
    })
}

fn from_rendered(source: &str, base: &Url) -> Option<Extracted> {
    let page = Html::parse_document(source);
    if is_x_url(base) {
        if let Some(extracted) = from_x_rendered(&page, base) {
            return Some(extracted);
        }
    }
    let structured = Metadata::structured(&page);
    let metadata = Metadata::read(&page, dominant_scope(&page), base, &structured);
    if let Some(content) = readability(source, base) {
        return Some(extracted(metadata, content, "rendered"));
    }
    let content = body_content(&page, base)?;
    if is_x_url(base) && !content.useful() {
        return None;
    }
    Some(extracted(metadata, content, "rendered"))
}

fn from_x_rendered(page: &Html, base: &Url) -> Option<Extracted> {
    let body = x_article::rendered_body(page)?;
    let content = sanitize::element(body, base, Mode::Content).filter(Sanitized::visible)?;
    let structured = Metadata::structured(page);
    let mut metadata = Metadata::read(page, dominant_scope(page), base, &structured);
    if let Some(title) = x_article::rendered_title(page) {
        metadata.title = title;
    }
    Some(extracted(metadata, content, "x"))
}

fn body_content(page: &Html, base: &Url) -> Option<Sanitized> {
    let body = page.select(&select("body")).next()?;
    sanitize::element(body, base, Mode::Body).filter(Sanitized::visible)
}

fn readability(source: &str, base: &Url) -> Option<Sanitized> {
    let config = Config {
        keep_classes: true,
        strict_visibility: true,
        ..Config::default()
    };
    let cleaned = sanitize::preclean(source);
    let mut reader = Readability::new(cleaned.as_str(), Some(base.as_str()), Some(config)).ok()?;
    let article = reader.parse().ok()?;
    sanitize::html(&article.content, base, Mode::Content).filter(Sanitized::useful)
}

fn extracted(metadata: Metadata, content: Sanitized, method: &str) -> Extracted {
    let rendered_fallback = if method == "body" && !content.useful() {
        RenderedFallback::Optional
    } else {
        RenderedFallback::None
    };
    Extracted {
        metadata,
        html: content.html,
        text: content.text,
        extraction_method: method.into(),
        rendered_fallback,
    }
}

fn fallback(metadata: Metadata, rendered_fallback: RenderedFallback) -> Extracted {
    Extracted {
        metadata,
        html: String::new(),
        text: String::new(),
        extraction_method: "empty".into(),
        rendered_fallback,
    }
}

fn empty(metadata: Metadata) -> Extracted {
    fallback(metadata, RenderedFallback::Optional)
}

fn is_x_host(host: &str) -> bool {
    matches!(
        host,
        "x.com" | "www.x.com" | "twitter.com" | "www.twitter.com"
    )
}

fn is_x_url(base: &Url) -> bool {
    base.host_str().is_some_and(is_x_host)
}

fn x_route(base: &Url) -> Option<(&str, &str)> {
    if !is_x_url(base) {
        return None;
    }
    let [_, kind, id] = base.path().trim_matches('/').split('/').collect::<Vec<_>>()[..] else {
        return None;
    };
    (matches!(kind, "article" | "status")
        && !id.is_empty()
        && id.bytes().all(|byte| byte.is_ascii_digit()))
    .then_some((kind, id))
}

fn dominant_scope(page: &Html) -> ElementRef<'_> {
    page.select(&select("article, main, [role=main]"))
        .max_by_key(|element| element.text().collect::<String>().len())
        .or_else(|| page.select(&select("body")).next())
        .unwrap_or_else(|| page.root_element())
}

fn select(css: &str) -> Selector {
    Selector::parse(css).expect("valid static selector")
}

fn escape(output: &mut String, text: &str) {
    for character in text.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            _ => output.push(character),
        }
    }
}

fn attr(output: &mut String, name: &str, value: &str) {
    output.push(' ');
    output.push_str(name);
    output.push_str("=\"");
    escape(output, value);
    output.push('"');
}

fn resolve(base: &Url, value: &str, allow_mail: bool) -> Option<Url> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    base.join(value)
        .ok()
        .filter(|url| safe_url(url, allow_mail))
}

pub(crate) fn safe_url(url: &Url, allow_mail: bool) -> bool {
    match url.scheme() {
        "http" | "https" => url.has_host(),
        "mailto" => allow_mail && !url.path().is_empty(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD_STYLE: &str = include_str!("../tests/fixtures/old-style.html");
    const SPARSE: &str = include_str!("../tests/fixtures/sparse-blog.html");
    const COMPETING: &str = include_str!("../tests/fixtures/competing-metadata.html");

    #[test]
    fn substack_uses_post_body_and_rejects_chrome_only_pages() {
        let body = r#"<article class="newsletter-post"><div class="body markup"><p>A short <strong>post</strong>.</p>
            <div class="subscription-widget"><p>Sign up for more.</p></div></div></article>"#;
        let chrome = "<article><p>Discussion about this post and other news.</p></article>";
        let marker = r#"<meta property="og:image" content="https://substackcdn.com/example.jpg">"#;
        let hosted = Url::parse("https://writer.substack.com/p/post").unwrap();
        let custom = Url::parse("https://writer.test/p/post").unwrap();
        for (url, prefix) in [(&hosted, ""), (&custom, marker)] {
            let result = article(&format!("{prefix}{body}{chrome}"), url).unwrap();
            assert_eq!(result.text, "A short post.");
            assert!(result.html.contains("<strong>post</strong>"));
            assert!(!result.html.contains("Sign up"));
            assert_eq!(result.extraction_method, "substack");
            assert_eq!(
                article(&format!("{prefix}{chrome}"), url).err().as_deref(),
                Some("Substack did not provide readable content for this post")
            );
        }
        let generic = article(chrome, &custom).unwrap();
        assert_ne!(generic.extraction_method, "substack");
        assert!(generic.text.contains("Discussion about this post"));
    }

    #[test]
    fn x_uses_matching_embedded_article_and_rejects_shells() {
        let url = Url::parse("https://x.com/writer/article/123").unwrap();
        let payload = serde_json::json!({"data": {"tweet_result_by_rest_id": {
            "rest_id": "123", "result": {"article": {"article_results": {"result": {
                "__typename": "ArticleEntity",
                "content_state": {"blocks": [
                    {"type":"header-two","text":"Heading"},
                    {"type":"unstyled","text":"😀 bold <safe>", "inline_style_ranges":[{"offset":3,"length":4,"style":"Bold"}]},
                    {"type":"ordered-list-item","text":"First"},
                    {"type":"ordered-list-item","text":"Second"}
                ]}
            }}}}
        }}});
        let literal = serde_json::to_string(&payload.to_string()).unwrap();
        let html = format!(
            r#"<meta property="og:title" content="Example"><script>kind:"Result.Ok",value:{literal}</script>"#
        );
        let extracted = article(&html, &url).unwrap();
        assert_eq!(extracted.extraction_method, "x");
        assert!(extracted
            .html
            .contains("<strong>bold</strong> &lt;safe&gt;"));
        assert!(extracted.html.contains(
            "<ol><li data-text-block=\"b3\">First</li><li data-text-block=\"b4\">Second</li></ol>"
        ));
        let other = Url::parse("https://x.com/writer/article/456").unwrap();
        let fallback = article(&html, &other).unwrap();
        assert!(fallback.needs_rendered_fallback());
        assert_eq!(
            rendered_fallback(fallback, None).err().as_deref(),
            Some(X_ARTICLE_UNAVAILABLE)
        );
        let shell = article("<main>Sign in</main>", &url).unwrap();
        assert!(shell.needs_rendered_fallback());
        assert_eq!(
            rendered_fallback(shell, None).err().as_deref(),
            Some(X_ARTICLE_UNAVAILABLE)
        );
    }

    #[test]
    fn x_rendered_article_extracts_article_body_and_rejects_login_walls() {
        let url = Url::parse("https://x.com/writer/article/123").unwrap();
        let status = Url::parse("https://x.com/writer/status/123").unwrap();
        let static_shell = "<html><body><main>Post Log in Sign up</main></body></html>";
        let rendered = r#"<html><head>
            <meta property="og:title" content="Fallback title">
            <meta property="og:description" content="A description from X.">
            <meta name="author" content="Ada">
            <meta property="article:published_time" content="2026-12-13T14:16:20Z">
            </head><body><div class="relative flex flex-col">
            <h1 data-article-part="title">How to Hire <em>Engineers</em> in 2027</h1>
            <div data-article-part="byline"><span>11 min read</span></div>
            <div data-article-part="body"><style>.x{}</style><div class="x-article-body">
            <p>First paragraph with <strong>bold</strong> and <a href="/link">a link</a>.</p>
            <script>alert(1)</script><h2>Heading</h2><ul><li>One</li><li>Two</li></ul>
            <img src="https://pbs.twimg.com/media/example.jpg"></div></div>
            </div></body></html>"#;
        for (page_url, initial) in [
            (&url, article(static_shell, &url).unwrap()),
            (&status, article(static_shell, &status).unwrap()),
        ] {
            assert!(initial.needs_rendered_fallback());
            let result = rendered_fallback(
                initial,
                Some(&RenderedPage {
                    html: rendered.into(),
                    url: page_url.clone(),
                }),
            )
            .unwrap();
            assert_eq!(result.extraction_method, "x");
            assert_eq!(result.metadata.title, "How to Hire Engineers in 2027");
            assert_eq!(result.metadata.authors, ["Ada"]);
            assert_eq!(
                result.metadata.published_at.as_deref(),
                Some("2026-12-13T14:16:20Z")
            );
            assert!(result.text.contains("First paragraph"));
            assert!(result.text.contains("Heading"));
            assert!(result.html.contains("<strong>bold</strong>"));
            assert!(result.html.contains("https://x.com/link"));
            assert!(result
                .html
                .contains("https://pbs.twimg.com/media/example.jpg"));
            assert!(!result.html.contains("<script"));
            assert!(!result.html.contains("<style"));
        }

        let login_wall = RenderedPage {
            html: static_shell.into(),
            url: url.clone(),
        };
        let initial = article(static_shell, &url).unwrap();
        assert_eq!(
            rendered_fallback(initial, Some(&login_wall))
                .err()
                .as_deref(),
            Some(X_ARTICLE_UNAVAILABLE)
        );

        let status_login_wall = RenderedPage {
            html: static_shell.into(),
            url: status.clone(),
        };
        let initial = article(static_shell, &status).unwrap();
        let result = rendered_fallback(initial, Some(&status_login_wall)).unwrap();
        assert_eq!(result.extraction_method, "empty");
        assert!(result.html.is_empty());
        assert!(!result.text.contains("Log in"));
    }

    #[test]
    fn reads_visible_metadata_from_a_short_article() {
        let base = Url::parse("https://www.notebook.test/notes/backups").unwrap();
        let result = article(SPARSE, &base).unwrap();
        assert_eq!(result.metadata.title, "A short note on backups");
        assert!(result.metadata.description.is_empty());
        assert_eq!(result.metadata.authors, ["Ada Kim"]);
        assert_eq!(
            result.metadata.published_at.as_deref(),
            Some("2026-02-03T00:00:00Z")
        );
        assert!(result.text.contains("verified a restore"));
        assert!(result.text.contains("Backup diagram"));
        assert!(!result.text.contains("Recent entries"));
        assert!(!result.text.contains("Site editor"));
        let missing_title = article("<article><p>A short article.</p></article>", &base).unwrap();
        assert_eq!(missing_title.metadata.title, "notebook.test");
    }

    #[test]
    fn chooses_matching_article_entity_and_falls_back_per_field() {
        let base = Url::parse("https://journal.test/posts/this-one").unwrap();
        let result = article(COMPETING, &base).unwrap();
        assert_eq!(result.metadata.title, "The right post");
        assert_eq!(
            result.metadata.description,
            "A description from the page metadata."
        );
        assert_eq!(result.metadata.authors, ["Ada Kim"]);
        assert_eq!(result.metadata.publisher, "Journal");
        assert_eq!(result.metadata.published_at, None);
        assert!(result.html.contains("An actual short article"));
    }

    #[test]
    fn falls_back_to_body_and_stores_empty_articles() {
        let base = Url::parse("https://example.test/article").unwrap();
        let page = r#"<html><body><nav>Menu</nav><main><h2>Heading</h2>
            <p>This note contains actual prose.</p></main><footer>Foot</footer></body></html>"#;
        let result = article(page, &base).unwrap();
        assert_eq!(result.extraction_method, "body");
        assert!(result.text.contains("This note contains actual prose."));
        assert!(!result.html.contains("Menu"));
        assert!(!result.html.contains("Foot"));
        assert!(result.html.contains("data-text-block=\"b"));

        let empty = article("<html><body> </body></html>", &base).unwrap();
        assert_eq!(empty.extraction_method, "empty");
        assert_eq!(empty.html, "");
        assert_eq!(empty.text, "");
    }

    #[test]
    fn rendered_fallback_prefers_rendered_readability_and_body_before_raw_body() {
        let base = Url::parse("https://example.test/app").unwrap();
        let raw =
            "<html><head><title>Raw shell</title></head><body><p>Static shell.</p></body></html>";
        assert_eq!(article(raw, &base).unwrap().extraction_method, "body");

        let prose = "This rendered article contains enough prose to satisfy the readable content threshold. ".repeat(4);
        let rendered = format!(
            "<html><head><title>Rendered title</title></head><body><article><h1>Rendered title</h1><p>{prose}</p></article></body></html>"
        );
        let page = RenderedPage {
            html: rendered,
            url: Url::parse("https://example.test/app/final").unwrap(),
        };
        let result = rendered_fallback(article(raw, &base).unwrap(), Some(&page)).unwrap();
        assert_eq!(result.extraction_method, "rendered");
        assert!(result.text.contains("rendered article"));
        assert_eq!(result.metadata.title, "Rendered title");

        let short = RenderedPage {
            html: "<html><head><title>Short rendered</title></head><body><p>Short rendered passage.</p></body></html>".into(),
            url: base.clone(),
        };
        let result = rendered_fallback(article(raw, &base).unwrap(), Some(&short)).unwrap();
        assert_eq!(result.extraction_method, "rendered");
        assert!(result.text.contains("Short rendered passage."));
        assert_eq!(result.metadata.title, "Short rendered");
    }

    #[test]
    fn rendered_fallback_keeps_raw_body_or_empty_when_rendering_yields_nothing() {
        let base = Url::parse("https://example.test/app").unwrap();
        let raw = "<html><head><title>Raw shell</title></head><body><p>Raw fallback text.</p></body></html>";
        let result = rendered_fallback(article(raw, &base).unwrap(), None).unwrap();
        assert_eq!(result.extraction_method, "body");
        assert!(result.text.contains("Raw fallback text."));

        let empty_page = RenderedPage {
            html: "<html><body> </body></html>".into(),
            url: base.clone(),
        };
        let result = rendered_fallback(article(raw, &base).unwrap(), Some(&empty_page)).unwrap();
        assert_eq!(result.extraction_method, "body");
        assert!(result.text.contains("Raw fallback text."));
        assert_eq!(result.metadata.title, "Raw shell");

        let empty = article("<html><body> </body></html>", &base).unwrap();
        assert_eq!(empty.extraction_method, "empty");
        let result = rendered_fallback(empty, Some(&empty_page)).unwrap();
        assert_eq!(result.extraction_method, "empty");
        assert_eq!(result.html, "");
    }

    #[test]
    fn rendered_fallback_leaves_useful_static_extraction_untouched() {
        let base = Url::parse("https://example.test/app").unwrap();
        let prose =
            "Static article content that is long enough for readability to keep it. ".repeat(4);
        let raw = format!("<html><body><article><p>{prose}</p></article></body></html>");
        let initial = article(&raw, &base).unwrap();
        assert_eq!(initial.extraction_method, "readability");
        assert!(!initial.needs_rendered_fallback());
        let page = RenderedPage {
            html: "<html><body><p>Replacement rendered text.</p></body></html>".into(),
            url: base.clone(),
        };
        let result = rendered_fallback(initial, Some(&page)).unwrap();
        assert_eq!(result.extraction_method, "readability");
        assert!(result.text.contains("Static article content"));
        assert!(!result.text.contains("Replacement rendered text"));

        let body_prose =
            "A static body fallback with enough text to count as useful content. ".repeat(4);
        let raw = format!("<html><body><header><p>{body_prose}</p></header></body></html>");
        let initial = article(&raw, &base).unwrap();
        assert_eq!(initial.extraction_method, "body");
        assert!(!initial.needs_rendered_fallback());
        let result = rendered_fallback(initial, Some(&page)).unwrap();
        assert_eq!(result.extraction_method, "body");
        assert!(result.text.contains("static body fallback"));
        assert!(!result.text.contains("Replacement rendered text"));
    }

    #[test]
    fn preserves_old_layout_as_readable_content() {
        let result = article(
            OLD_STYLE,
            &Url::parse("https://example.test/essays/one").unwrap(),
        )
        .unwrap();
        assert!(!result.html.is_empty());
        assert!(result.text.contains("Choose a problem"));
        assert!(!result.html.contains("border="));
        assert!(!result.html.contains("width="));
        assert!(!result.html.contains("pixel.gif"));
        assert!(result.html.contains("<p"));
        assert_eq!(
            result.metadata.description,
            "Choose a problem worth working on."
        );
        assert_eq!(result.metadata.title, "How to Do Great Work");
    }

    #[test]
    fn preserves_article_structure_and_metadata() {
        let page = r#"<html lang="en"><head><title>Fallback</title>
            <link rel="canonical" href="/article"><script type="application/ld+json">
            {"@graph":[{"@type":"Person","name":"Unrelated"},{"@type":"TechArticle","headline":"Timelines",
            "author":[{"name":"Ada"},{"name":"Lin"}],"publisher":{"name":"Slate"},"keywords":"databases, systems"}]}</script></head>
            <body><article><h1>Timelines</h1><p>A database can keep a logical copy of its state while accepting new writes.
            The details matter when independent readers try to reason about time and <a href="../snapshots">snapshots</a>.</p>
            <div class="newsletter">Please subscribe</div><h2>Ordering</h2><pre class="language-rust"><div>let x = 1;</div><div>let y = 2;</div></pre>
            <figure><img width="400" src="figure.png" alt="Graph"><figcaption>A figure.</figcaption></figure>
            <img width="1" height="1" src="pixel.gif"><ol><li>First<ul><li>Nested</li></ul></li></ol>
            <table><tr><th colspan="2">Header</th></tr><tr><td>One</td><td>Two</td></tr></table>
            </article></body></html>"#;
        let base = Url::parse("https://example.test/essays/one").unwrap();
        let result = article(page, &base).unwrap();
        assert_eq!(result.metadata.title, "Timelines");
        assert_eq!(result.metadata.authors, ["Ada", "Lin"]);
        assert_eq!(
            result.metadata.canonical_url,
            "https://example.test/article"
        );
        assert_eq!(result.extraction_method, "readability");
        assert!(result
            .html
            .contains(r#"href="https://example.test/snapshots""#));
        assert!(result
            .html
            .contains(r#"src="https://example.test/essays/figure.png""#));
        assert!(result.html.contains(r#"class="language-rust""#));
        assert!(result.html.contains("let x = 1;\nlet y = 2;"));
        assert!(result.html.contains("A figure."));
        assert!(result.html.contains("Nested"));
        assert!(result.html.contains("colspan=\"2\""));
        assert!(!result.html.contains("pixel.gif"));
        assert!(!result.html.contains("Please subscribe"));
        assert!(!result.html.contains("width="));
        assert!(!result.html.contains("border="));
        assert!(result.text.contains("First"));
    }

    #[test]
    fn validates_content_types_and_decodes_declared_and_meta_charsets() {
        assert_eq!(
            validate_content_type("text/html; charset=utf-8").unwrap(),
            "text/html"
        );
        assert_eq!(
            validate_content_type("application/xhtml+xml").unwrap(),
            "application/xhtml+xml"
        );
        assert!(validate_content_type("application/pdf").is_err());
        assert!(validate_content_type("").is_err());

        let latin1 = b"<html><body><p>Caf\xE9</p></body></html>";
        let decoded = decode_html(latin1, Some("ISO-8859-1"));
        assert!(decoded.contains("Café"));
        let meta = b"<meta charset=windows-1252><p>\x93Hello\x94</p>";
        let decoded = decode_html(meta, None);
        assert!(decoded.contains("“Hello”"));
        let utf8 = b"\xEF\xBB\xBF<p>Snowman \xE2\x98\x83</p>";
        let decoded = decode_html(utf8, Some("windows-1252"));
        assert!(decoded.starts_with("<p>Snowman"));
        assert!(decoded.contains('☃'));
        assert_eq!(
            content_type_charset("text/html; charset=\"ISO-8859-1\""),
            Some("ISO-8859-1")
        );
    }

    #[test]
    fn rendered_http_fallback_accepts_articles_and_rejects_challenge_pages() {
        let url = Url::parse("https://example.test/blocked-article").unwrap();
        let prose = "Rendered article content that passes the readable threshold. ".repeat(5);
        let article_page = RenderedPage {
            html: format!(
                "<html><head><title>Rendered title</title></head><body><article><h1>Rendered title</h1><p>{prose}</p></article></body></html>"
            ),
            url: url.clone(),
        };
        let extracted = rendered_article(&article_page).unwrap();
        assert_eq!(extracted.extraction_method, "rendered");
        assert_eq!(extracted.metadata.title, "Rendered title");
        assert!(extracted.text.contains("Rendered article content"));

        let challenge = RenderedPage {
            html: "<html><head><title>Just a moment...</title></head><body><p>Enable JavaScript and cookies to continue.</p></body></html>".into(),
            url,
        };
        assert!(rendered_article(&challenge).is_none());
    }

    #[test]
    fn http_failures_identify_renderable_statuses() {
        let url = Url::parse("https://example.test/article").unwrap();
        for status in [StatusCode::FORBIDDEN, StatusCode::TOO_MANY_REQUESTS] {
            let error = FetchError::status(status, url.clone());
            assert!(error.allows_rendered_fallback());
            assert_eq!(error.url(), Some(&url));
            assert_eq!(
                String::from(error),
                format!("Unexpected HTTP status: {status}")
            );
        }
        let not_found = FetchError::status(StatusCode::NOT_FOUND, url.clone());
        assert!(!not_found.allows_rendered_fallback());
        assert_eq!(not_found.url(), Some(&url));
        assert!(!FetchError::other("Fetch article: failed").allows_rendered_fallback());
    }
}
