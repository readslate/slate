use crate::document::{safe_url, Block, Document, Inline};
use dom_smoothie::{Config, Readability};
use ego_tree::{iter::Edge, NodeRef};
use encoding_rs::{Encoding, UTF_8};
use reqwest::header::CONTENT_TYPE;
use scraper::{ElementRef, Html, Node, Selector};
use std::time::Duration;
use url::Url;

pub(crate) mod metadata;
mod sanitize;
mod x_article;
use metadata::Metadata;
use sanitize::{Mode, Sanitized};

const MAX_BODY: usize = 10 << 20;
pub(super) const MAX_DOM_DEPTH: usize = 256;
type DomNode<'a> = NodeRef<'a, Node>;

pub struct Extracted {
    pub metadata: Metadata,
    pub html: String,
    pub text: String,
    pub document: Option<Document>,
    pub extraction_method: String,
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

pub async fn fetch(client: &reqwest::Client, url: Url) -> Result<(String, Url), String> {
    let mut response = client
        .get(url)
        .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|error| format!("Fetch article: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("Unexpected HTTP status: {}", response.status()));
    }
    let final_url = response.url().clone();
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .ok_or("Response did not identify an HTML content type")?;
    validate_content_type(content_type)?;
    let charset = content_type_charset(content_type).map(str::to_owned);
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("Read article: {error}"))?
    {
        if bytes.len() + chunk.len() > MAX_BODY {
            return Err("Article is too large".into());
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

    if let [_, "article", id] = base.path().trim_matches('/').split('/').collect::<Vec<_>>()[..] {
        if matches!(
            host,
            "x.com" | "www.x.com" | "twitter.com" | "www.twitter.com"
        ) && !id.is_empty()
            && id.bytes().all(|byte| byte.is_ascii_digit())
        {
            let html = x_article::body(&page, id)
                .ok_or("X did not provide readable content for this article")?;
            let content = sanitize::html(&html, base, Mode::Content)
                .filter(Sanitized::visible)
                .ok_or("X did not provide readable content for this article")?;
            let metadata = Metadata::read(&page, scope, base, &structured);
            return Ok(extracted(metadata, content, "x", base));
        }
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
        return Ok(extracted(metadata, content, "substack", base));
    }

    let metadata = Metadata::read(&page, scope, base, &structured);
    if let Some(content) = readability(source, base) {
        return Ok(extracted(metadata, content, "readability", base));
    }
    if let Some(body) = page.select(&select("body")).next() {
        if let Some(content) = sanitize::element(body, base, Mode::Body).filter(Sanitized::visible)
        {
            return Ok(extracted(metadata, content, "body", base));
        }
    }
    Ok(Extracted {
        metadata,
        html: String::new(),
        text: String::new(),
        document: None,
        extraction_method: "empty".into(),
    })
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

fn extracted(metadata: Metadata, content: Sanitized, method: &str, base: &Url) -> Extracted {
    let document = recover_document(&content.html, base, &metadata.title);
    Extracted {
        metadata,
        html: content.html,
        text: content.text,
        document,
        extraction_method: method.into(),
    }
}

fn dominant_scope(page: &Html) -> ElementRef<'_> {
    page.select(&select("article, main, [role=main]"))
        .max_by_key(|element| element.text().collect::<String>().len())
        .or_else(|| page.select(&select("body")).next())
        .unwrap_or_else(|| page.root_element())
}

pub(crate) fn recover_document(html: &str, base: &Url, title: &str) -> Option<Document> {
    let fragment = Html::parse_fragment(html);
    let html = normalize_root(fragment.root_element(), base)?;
    let fragment = Html::parse_fragment(&html);
    let mut blocks = flow(*fragment.root_element(), true);
    if blocks
        .first()
        .is_some_and(|first| first.kind == "heading" && title_key(&first.text) == title_key(title))
    {
        blocks.remove(0);
    }
    let document = Document::new(
        blocks
            .into_iter()
            .flat_map(Block::with_readable_defaults)
            .collect(),
    );
    let (length, _) = readable_body(&document.blocks);
    (length > 0 && document.valid()).then_some(document)
}

fn normalize_root(root: ElementRef<'_>, base: &Url) -> Option<String> {
    let mut depth = 0;
    for edge in root.traverse() {
        match edge {
            Edge::Open(_) => {
                depth += 1;
                if depth > MAX_DOM_DEPTH {
                    return None;
                }
            }
            Edge::Close(_) => depth -= 1,
        }
    }
    let mut html = String::new();
    for child in root.children() {
        normalize(child, base, &mut html);
    }
    Some(html)
}

fn readable_body(blocks: &[Block]) -> (usize, bool) {
    let mut length = 0;
    let mut prose = false;
    for block in blocks {
        if matches!(
            block.kind.as_str(),
            "paragraph" | "list_item" | "table_cell" | "code"
        ) {
            let plain_text = block.inlines.is_empty()
                || block
                    .inlines
                    .iter()
                    .any(|inline| inline.kind == "text" && metadata::usable(&inline.text));
            if plain_text && metadata::usable(&block.text) {
                length += block.text.chars().count();
                prose |= block.kind == "paragraph";
            }
        }
        let (child_length, child_prose) = readable_body(&block.children);
        length += child_length;
        prose |= child_prose;
    }
    (length, prose)
}

fn title_key(title: &str) -> String {
    title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn select(css: &str) -> Selector {
    Selector::parse(css).expect("valid static selector")
}

fn element_name(node: DomNode<'_>) -> &str {
    node.value()
        .as_element()
        .map_or("", |element| element.name())
}

fn attributes(element: ElementRef<'_>) -> String {
    format!(
        "{} {}",
        element.attr("class").unwrap_or_default(),
        element.attr("id").unwrap_or_default()
    )
    .to_ascii_lowercase()
}

fn noisy(element: ElementRef<'_>) -> bool {
    const TAGS: &[&str] = &[
        "script", "style", "noscript", "template", "iframe", "form", "button", "input", "select",
        "textarea", "nav", "header", "footer", "aside", "svg", "link", "meta", "object", "embed",
        "picture", "source", "canvas", "video", "audio", "map", "area",
    ];
    const HINTS: &[&str] = &[
        "advert",
        "sponsor",
        "promo",
        "banner",
        "newsletter",
        "subscribe",
        "subscription-widget",
        "signup",
        "share",
        "social",
        "related",
        "recommended",
        "comment",
        "popup",
        "modal",
        "cookie",
        "consent",
        "paywall",
        "breadcrumb",
        "sidebar",
        "widget",
        "byline",
        "author-box",
    ];
    let hints = attributes(element);
    element.attr("hidden").is_some()
        || element.attr("aria-hidden") == Some("true")
        || TAGS.contains(&element.value().name())
        || HINTS.iter().any(|hint| hints.contains(hint))
}

fn tracking_image(image: ElementRef<'_>) -> bool {
    let src = image.attr("src").unwrap_or_default();
    let hints = format!(
        "{src} {} {}",
        attributes(image),
        image.attr("alt").unwrap_or_default()
    )
    .to_ascii_lowercase();
    let tiny = |value: &str| {
        value
            .trim()
            .trim_end_matches("px")
            .parse::<u32>()
            .is_ok_and(|pixels| (1..=2).contains(&pixels))
    };
    src.trim().is_empty()
        || ["width", "height"].iter().any(|dimension| {
            image.attr(dimension).is_some_and(tiny)
                || image
                    .attr("style")
                    .unwrap_or_default()
                    .split(';')
                    .filter_map(|declaration| declaration.split_once(':'))
                    .any(|(name, value)| name.trim().eq_ignore_ascii_case(dimension) && tiny(value))
        })
        || [
            "tracking-pixel",
            "tracking_pixel",
            "pixel.gif",
            "pixel.png",
            "spacer",
            "beacon",
            "1x1",
            "blank.gif",
            "transparent.gif",
        ]
        .iter()
        .any(|hint| hints.contains(hint))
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

fn structural(tag: &str) -> bool {
    matches!(
        tag,
        "p" | "div"
            | "article"
            | "main"
            | "section"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "ul"
            | "ol"
            | "li"
            | "blockquote"
            | "pre"
            | "figure"
            | "figcaption"
            | "hr"
            | "table"
            | "thead"
            | "tbody"
            | "tfoot"
            | "tr"
            | "td"
            | "th"
    )
}

fn normalize(node: DomNode<'_>, base: &Url, output: &mut String) {
    if let Node::Text(text) = node.value() {
        escape(output, text);
        return;
    }
    let Some(element) = ElementRef::wrap(node) else {
        return;
    };
    let source_tag = element.value().name();
    if noisy(element) || (source_tag == "img" && tracking_image(element)) {
        return;
    }
    let tag = match source_tag {
        "div" | "main" | "article" | "section" => "div",
        tag if structural(tag) => tag,
        "code" | "a" | "strong" | "b" | "i" | "em" | "u" | "s" | "del" | "ins" | "mark"
        | "small" | "sub" | "sup" | "img" | "br" | "time" => source_tag,
        _ => {
            for child in node.children() {
                normalize(child, base, output);
            }
            return;
        }
    };
    let image_src = element
        .attr("src")
        .and_then(|src| resolve(base, src, false));
    if tag == "img" && image_src.is_none() {
        return;
    }
    output.push('<');
    output.push_str(tag);
    let allowed: &[&str] = match tag {
        "a" => &["title"],
        "img" => &["alt", "title"],
        "code" | "pre" => &["class"],
        "time" => &["datetime"],
        "td" | "th" => &["colspan", "rowspan"],
        _ => &[],
    };
    for name in allowed {
        if let Some(value) = element.attr(name) {
            attr(output, name, value.trim());
        }
    }
    if tag == "a" {
        if let Some(href) = element
            .attr("href")
            .and_then(|href| resolve(base, href, true))
        {
            attr(output, "href", href.as_str());
        }
    }
    if let Some(src) = image_src.filter(|_| tag == "img") {
        attr(output, "src", src.as_str());
    }
    output.push('>');
    if matches!(tag, "br" | "hr" | "img") {
        return;
    }
    if tag == "pre" {
        let only_code = node
            .children()
            .filter(|child| !matches!(child.value(), Node::Text(text) if text.trim().is_empty()))
            .collect::<Vec<_>>();
        if let [code] = &only_code[..] {
            if let Some(code) =
                ElementRef::wrap(*code).filter(|element| element.value().name() == "code")
            {
                output.push_str("<code");
                if let Some(class) = code.attr("class") {
                    attr(output, "class", class);
                }
                output.push('>');
                escape(output, &pre_text(*code));
                output.push_str("</code></pre>");
                return;
            }
        }
        escape(output, &pre_text(node));
    } else {
        for child in node.children() {
            normalize(child, base, output);
        }
    }
    output.push_str("</");
    output.push_str(tag);
    output.push('>');
}

fn pre_text(node: DomNode<'_>) -> String {
    let mut out = String::new();
    for child in node.children() {
        if let Node::Text(text) = child.value() {
            out.push_str(text);
        }
        if let Some(element) = ElementRef::wrap(child).filter(|element| !noisy(*element)) {
            let name = element.value().name();
            if name == "br" {
                out.push('\n');
                continue;
            }
            let line = structural(name);
            if line && !out.is_empty() && !out.ends_with('\n') {
                out.push('\n');
            }
            let text = pre_text(child);
            out.push_str(&text);
            if line && !text.is_empty() && !text.ends_with('\n') {
                out.push('\n');
            }
        }
    }
    out
}

fn flow(node: DomNode<'_>, allow_images: bool) -> Vec<Block> {
    let mut blocks = Vec::new();
    let mut inlines = Vec::new();
    flow_children(node, allow_images, &mut blocks, &mut inlines);
    flush(&mut blocks, &mut inlines);
    blocks
}

fn flow_children(
    node: DomNode<'_>,
    allow_images: bool,
    blocks: &mut Vec<Block>,
    inlines: &mut Vec<Inline>,
) {
    for child in node.children() {
        let tag = element_name(child);
        if structural(tag) || tag == "img" {
            flush(blocks, inlines);
            blocks.extend(convert(child, allow_images));
        } else if child
            .descendants()
            .skip(1)
            .any(|nested| structural(element_name(nested)) || element_name(nested) == "img")
        {
            flow_children(child, allow_images, blocks, inlines);
        } else {
            collect_inline(child, &[], "", inlines);
        }
    }
}

fn flush(blocks: &mut Vec<Block>, pending: &mut Vec<Inline>) {
    let mut part = Vec::new();
    for item in std::mem::take(pending) {
        if item.kind == "break"
            && part
                .last()
                .is_some_and(|last: &Inline| last.kind == "break")
        {
            push_paragraph(blocks, std::mem::take(&mut part));
        } else {
            part.push(item);
        }
    }
    push_paragraph(blocks, part);
}

fn push_paragraph(blocks: &mut Vec<Block>, inlines: Vec<Inline>) {
    let mut block = Block::new("paragraph");
    block.set_inlines(trim_inlines(inlines));
    if !block.text.trim().is_empty() {
        blocks.push(block);
    }
}

fn collect_inline(node: DomNode<'_>, marks: &[String], href: &str, out: &mut Vec<Inline>) {
    if let Node::Text(text) = node.value() {
        let mut sanitized = String::new();
        for character in text.chars() {
            if matches!(character, ' ' | '\t' | '\n' | '\r' | '\x0c') {
                if !sanitized.ends_with(' ') {
                    sanitized.push(' ');
                }
            } else {
                sanitized.push(character);
            }
        }
        if out
            .last()
            .is_none_or(|previous| previous.kind == "break" || previous.text.ends_with(' '))
        {
            sanitized = sanitized.trim_start_matches(' ').to_owned();
        }
        if sanitized.is_empty() {
            return;
        }
        let kind = if href.is_empty() { "text" } else { "link" };
        if let Some(previous) = out.last_mut().filter(|previous| {
            previous.kind == kind && previous.marks == marks && previous.href == href
        }) {
            previous.text.push_str(&sanitized);
        } else {
            out.push(Inline {
                kind: kind.into(),
                text: sanitized,
                href: href.into(),
                marks: marks.to_vec(),
            });
        }
        return;
    }
    let Some(element) = ElementRef::wrap(node) else {
        return;
    };
    let tag = element.value().name();
    if tag == "br" {
        out.push(Inline {
            kind: "break".into(),
            ..Inline::default()
        });
        return;
    }
    if tag == "img" {
        return;
    }
    let mark = match tag {
        "b" | "strong" => "bold",
        "i" | "em" => "italic",
        "code" => "code",
        _ => "",
    };
    let mut marks = marks.to_vec();
    if !mark.is_empty() && !marks.iter().any(|existing| existing == mark) {
        marks.push(mark.into());
    }
    let href = if tag == "a" {
        element.attr("href").unwrap_or_default()
    } else {
        href
    };
    for child in node.children() {
        collect_inline(child, &marks, href, out);
    }
}

fn trim_inlines(mut inlines: Vec<Inline>) -> Vec<Inline> {
    let meaningful = |inline: &Inline| inline.kind != "break" && !inline.text.trim().is_empty();
    let Some(first) = inlines.iter().position(meaningful) else {
        return Vec::new();
    };
    let last = inlines.iter().rposition(meaningful).unwrap_or(first);
    inlines.truncate(last + 1);
    inlines.drain(..first);
    for index in 0..inlines.len() {
        let before_break = inlines
            .get(index + 1)
            .is_some_and(|next| next.kind == "break");
        let after_break = index > 0 && inlines[index - 1].kind == "break";
        let last = index + 1 == inlines.len();
        let mut text = inlines[index].text.as_str();
        if index == 0 || after_break {
            text = text.trim_start_matches(' ');
        }
        if last || before_break {
            text = text.trim_end_matches(' ');
        }
        inlines[index].text = text.to_owned();
    }
    inlines.retain(|inline| inline.kind == "break" || !inline.text.is_empty());
    inlines
}

fn inline_children(node: DomNode<'_>) -> Vec<Inline> {
    let mut inlines = Vec::new();
    for child in node.children() {
        collect_inline(child, &[], "", &mut inlines);
    }
    trim_inlines(inlines)
}

fn convert(node: DomNode<'_>, allow_images: bool) -> Vec<Block> {
    let Some(element) = ElementRef::wrap(node) else {
        return Vec::new();
    };
    let tag = element.value().name();
    let block = match tag {
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
            let mut heading = Block::new("heading");
            heading.level = tag[1..].parse().ok();
            heading.set_inlines(inline_children(node));
            if heading.text.is_empty() {
                return Vec::new();
            }
            heading
        }
        "blockquote" => {
            let mut quote = Block::new("quote");
            quote.children = flow(node, allow_images);
            if quote.children.is_empty() {
                return Vec::new();
            }
            quote
        }
        "ul" | "ol" => {
            let mut list = Block::new("list");
            list.ordered = (tag == "ol").then_some(true);
            for child in node.children().filter(|child| element_name(*child) == "li") {
                let mut item = Block::new("list_item");
                let mut content = flow(child, allow_images);
                if content
                    .first()
                    .is_some_and(|first| first.kind == "paragraph")
                {
                    item.set_inlines(content.remove(0).inlines);
                }
                item.children = content;
                if !item.text.is_empty() || !item.children.is_empty() {
                    list.children.push(item);
                }
            }
            if list.children.is_empty() {
                return Vec::new();
            }
            list
        }
        "pre" => {
            let mut code = Block::new("code");
            code.text = pre_text(node).trim_matches('\n').to_owned();
            if code.text.trim().is_empty() {
                return Vec::new();
            }
            let class = element
                .select(&select("code"))
                .next()
                .and_then(|code| code.attr("class"))
                .or(element.attr("class"))
                .unwrap_or_default();
            code.language = class
                .split_whitespace()
                .find_map(|class| {
                    class
                        .strip_prefix("language-")
                        .or_else(|| class.strip_prefix("lang-"))
                })
                .unwrap_or_default()
                .into();
            code
        }
        "img" if allow_images => image(element),
        "img" => return Vec::new(),
        "figure" if allow_images => {
            let Some(img) = element.select(&select("img")).next() else {
                return flow(node, allow_images);
            };
            let mut photo = image(img);
            if let Some(caption) = element.select(&select("figcaption")).next() {
                photo.set_inlines(inline_children(*caption));
            }
            photo
        }
        "hr" => Block::new("divider"),
        "table" => {
            let rows: Vec<_> = element
                .select(&select("tr"))
                .filter(|row| {
                    row.ancestors()
                        .find(|parent| element_name(*parent) == "table")
                        .is_some_and(|parent| parent.id() == node.id())
                })
                .collect();
            let data_table = rows
                .iter()
                .any(|row| row.children().any(|child| element_name(child) == "th"));
            if !data_table {
                return flow(node, false);
            }
            let mut table = Block::new("table");
            for row in rows {
                let mut converted = Block::new("table_row");
                for cell in row
                    .children()
                    .filter_map(ElementRef::wrap)
                    .filter(|cell| matches!(cell.value().name(), "td" | "th"))
                {
                    let mut block = Block::new("table_cell");
                    block.header = (cell.value().name() == "th").then_some(true);
                    block.col_span = Some(span(cell, "colspan"));
                    block.row_span = Some(span(cell, "rowspan"));
                    block.set_inlines(inline_children(*cell));
                    converted.children.push(block);
                }
                if !converted.children.is_empty() {
                    table.children.push(converted);
                }
            }
            if table.children.is_empty() {
                return Vec::new();
            }
            table
        }
        _ => return flow(node, allow_images),
    };
    vec![block]
}

fn span(cell: ElementRef<'_>, name: &str) -> u32 {
    cell.attr(name)
        .and_then(|span| span.parse::<u32>().ok())
        .filter(|span| *span > 0)
        .unwrap_or(1)
}

fn image(element: ElementRef<'_>) -> Block {
    let mut image = Block::new("image");
    image.src = element.attr("src").unwrap_or_default().into();
    image.alt = element.attr("alt").unwrap_or_default().into();
    image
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
        assert_eq!(
            article(&html, &other).err().as_deref(),
            Some("X did not provide readable content for this article")
        );
        assert_eq!(
            article("<main>Sign in</main>", &url).err().as_deref(),
            Some("X did not provide readable content for this article")
        );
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
}
