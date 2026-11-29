use crate::document::{safe_url, Block, Document, Inline};
use ego_tree::{iter::Edge, NodeRef};
use scraper::{ElementRef, Html, Node, Selector};
use std::time::Duration;
use url::Url;

mod metadata;
use metadata::Metadata;

const MIN_TEXT: usize = 120;
const MAX_BODY: usize = 10 << 20;
const MAX_DOM_DEPTH: usize = 256;
type DomNode<'a> = NodeRef<'a, Node>;

pub struct Extracted {
    pub metadata: Metadata,
    pub html: String,
    pub text: String,
    pub document: Option<Document>,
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
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("Read article: {error}"))?
    {
        bytes.extend_from_slice(&chunk[..chunk.len().min(MAX_BODY - bytes.len())]);
        if bytes.len() == MAX_BODY {
            break;
        }
    }
    Ok((String::from_utf8_lossy(&bytes).into_owned(), final_url))
}

pub fn article(source: &str, base: &Url) -> Result<Extracted, String> {
    let page = Html::parse_document(source);
    let metadata = Metadata::read(&page, base);
    let root = article_root(&page).ok_or("Could not find article content")?;
    // Keep recursive normalization bounded for malformed source markup.
    let mut depth = 0;
    for edge in root.traverse() {
        match edge {
            Edge::Open(_) => {
                depth += 1;
                if depth > MAX_DOM_DEPTH {
                    return Err("Article HTML is nested too deeply".into());
                }
            }
            Edge::Close(_) => depth -= 1,
        }
    }
    let mut html = String::new();
    for child in root.children() {
        normalize(child, base, &mut html);
    }
    let normalized = Html::parse_fragment(&html);
    let mut blocks = flow(*normalized.root_element(), true);
    if blocks.first().is_some_and(|first| {
        first.kind == "heading" && title_key(&first.text) == title_key(&metadata.title)
    }) {
        blocks.remove(0);
    }
    let document = Document::new(blocks);
    let text = document.plain_text();
    if text.len() < MIN_TEXT {
        return Err("Could not find article content".into());
    }
    let document = document.valid().then_some(document);
    Ok(Extracted {
        metadata,
        html,
        text,
        document,
    })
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

fn in_chrome(element: ElementRef<'_>) -> bool {
    element
        .ancestors()
        .any(|parent| matches!(element_name(parent), "nav" | "aside" | "footer" | "header"))
}

fn article_root(page: &Html) -> Option<ElementRef<'_>> {
    let links = select("a");
    let paragraphs = select("p");
    let headings = select("h1,h2,h3,h4,h5,h6");
    let code = select("pre");
    let images = select("img");
    let mut candidates = Vec::new();
    let mut fallback = None;
    let mut best_length = 0;
    for element in page.select(&select("article, main, [role=main], div, section")) {
        if in_chrome(element) {
            continue;
        }
        let text: String = element.text().collect();
        let len = text.trim().len();
        if len == 0 {
            continue;
        }
        let link_len: usize = element
            .select(&links)
            .flat_map(|link| link.text())
            .map(str::len)
            .sum();
        let density = (link_len as f64 / len as f64).min(1.0);
        if len >= MIN_TEXT
            && len > best_length
            && density <= 0.5
            && matches!(element.value().name(), "div" | "section" | "article")
        {
            best_length = len;
            fallback = Some(element);
        }
        let bonus = match element.value().name() {
            "article" => 30.0,
            "main" => 20.0,
            _ if element.attr("role") == Some("main") => 20.0,
            "div" | "section"
                if [
                    "article", "post", "entry", "story", "content", "body", "blog", "main", "text",
                    " prose",
                ]
                .iter()
                .any(|hint| attributes(element).contains(hint)) =>
            {
                15.0
            }
            _ => continue,
        };
        let mut score = text.split_whitespace().count() as f64 * (1.0 - density);
        score += (element.select(&paragraphs).count() * 10
            + element.select(&headings).count() * 5
            + element.select(&code).count() * 6
            + element.select(&images).count() * 2) as f64;
        score += (text.matches([',', '，']).count() as f64 / 10.0).min(30.0);
        if density > 0.5 {
            score *= 0.3;
        }
        candidates.push((element, score + bonus));
    }
    let best = candidates
        .iter()
        .filter(|(root, score)| {
            !candidates.iter().any(|(other, other_score)| {
                *other_score >= score * 0.85
                    && other.ancestors().any(|ancestor| ancestor.id() == root.id())
            })
        })
        .max_by(|left, right| left.1.total_cmp(&right.1))
        .map(|(root, _)| *root);
    best.or(fallback)
        .or_else(|| page.select(&select("body")).next())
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
    TAGS.contains(&element.value().name()) || HINTS.iter().any(|hint| hints.contains(hint))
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

    #[test]
    fn preserves_old_layout_as_readable_content() {
        let result = article(
            OLD_STYLE,
            &Url::parse("https://example.test/essays/one").unwrap(),
        )
        .unwrap();
        let document = result.document.unwrap();
        assert!(document.valid());
        assert!(!document.blocks.iter().any(|block| block.kind == "table"));
        assert!(document
            .blocks
            .iter()
            .any(|block| block.kind == "paragraph"));
        assert!(!result.html.contains("border="));
        let encoded = serde_json::to_string(&document).unwrap();
        assert_eq!(
            Document::from_json(&encoded).unwrap().plain_text(),
            result.text
        );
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
        let blocks = &result.document.unwrap().blocks;
        assert_eq!(
            blocks
                .iter()
                .map(|block| block.kind.as_str())
                .collect::<Vec<_>>(),
            ["paragraph", "heading", "code", "image", "list", "table"]
        );
        assert_eq!(blocks[0].inlines[1].href, "https://example.test/snapshots");
        assert_eq!(blocks[2].text, "let x = 1;\nlet y = 2;");
        assert_eq!(blocks[2].language, "rust");
        assert_eq!(blocks[3].text, "A figure.");
        assert_eq!(blocks[5].children[0].children[0].col_span, Some(2));
        assert!(!result.html.contains("subscribe"));
        assert!(!result.html.contains("pixel.gif"));
        assert!(article("<main>Loading...</main>", &base).is_err());
    }
}
