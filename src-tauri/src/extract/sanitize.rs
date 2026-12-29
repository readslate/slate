use super::{attr, escape, resolve, select, MAX_DOM_DEPTH};
use scraper::{ElementRef, Html, Node};
use std::collections::VecDeque;
use url::Url;

const REMOVED_TAGS: &[&str] = &[
    "script", "style", "noscript", "template", "iframe", "svg", "object", "embed", "canvas",
    "video", "audio", "link", "meta", "base", "title", "frame", "frameset", "source", "track",
    "map", "area", "form", "input", "button", "select", "option", "optgroup", "textarea",
    "datalist", "output", "progress", "meter",
];

const ALLOWED_TAGS: &[&str] = &[
    "p",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "figure",
    "figcaption",
    "hr",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "td",
    "th",
    "dl",
    "dt",
    "dd",
    "a",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "del",
    "ins",
    "mark",
    "small",
    "sub",
    "sup",
    "code",
    "time",
    "br",
    "img",
];

const BLOCK_TAGS: &[&str] = &[
    "p",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "figure",
    "figcaption",
    "hr",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "td",
    "th",
    "dl",
    "dt",
    "dd",
];

const TEXT_LEAF_TAGS: &[&str] = &[
    "p",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "li",
    "figcaption",
    "td",
    "th",
    "dt",
    "dd",
];

const CONTAINER_TAGS: &[&str] = &["p", "h1", "h2", "h3", "h4", "h5", "h6"];

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Content,
    Body,
}

pub(crate) struct Sanitized {
    pub html: String,
    pub text: String,
    pub has_image: bool,
}

impl Sanitized {
    pub fn visible(&self) -> bool {
        self.text.chars().any(|ch| !ch.is_whitespace()) || self.has_image
    }

    pub fn useful(&self) -> bool {
        self.text.chars().count() >= 200 || self.has_image
    }
}

#[derive(Clone)]
enum OutNode {
    Text(String),
    Element(Element),
}

#[derive(Clone)]
struct Element {
    tag: &'static str,
    attrs: Vec<(&'static str, String)>,
    children: Vec<OutNode>,
}

impl Element {
    fn new(tag: &'static str) -> Self {
        Self {
            tag,
            attrs: Vec::new(),
            children: Vec::new(),
        }
    }
}

pub(crate) fn preclean(source: &str) -> String {
    let page = Html::parse_document(source);
    let mut output = String::new();
    serialize_source(page.tree.root(), 0, &mut output);
    output
}

fn serialize_source(node: ego_tree::NodeRef<'_, Node>, depth: usize, output: &mut String) {
    if depth > MAX_DOM_DEPTH {
        return;
    }
    match node.value() {
        Node::Text(text) => escape(output, text),
        Node::Element(_) => {
            let Some(element) = ElementRef::wrap(node) else {
                return;
            };
            let tag = element.value().name();
            if REMOVED_TAGS.contains(&tag)
                || matches!(tag, "header" | "nav" | "footer" | "aside")
                || hidden(element)
                || chrome_class(element)
            {
                return;
            }
            output.push('<');
            output.push_str(tag);
            for (name, value) in element.value().attrs() {
                attr(output, name, value);
            }
            output.push('>');
            if is_void(tag) {
                return;
            }
            for child in element.children() {
                serialize_source(child, depth + 1, output);
            }
            output.push_str("</");
            output.push_str(tag);
            output.push('>');
        }
        _ => {
            for child in node.children() {
                serialize_source(child, depth, output);
            }
        }
    }
}

fn is_void(tag: &str) -> bool {
    matches!(
        tag,
        "area"
            | "base"
            | "br"
            | "col"
            | "embed"
            | "hr"
            | "img"
            | "input"
            | "link"
            | "meta"
            | "param"
            | "source"
            | "track"
            | "wbr"
    )
}

pub(crate) fn html(source: &str, base: &Url, mode: Mode) -> Option<Sanitized> {
    let fragment = Html::parse_fragment(source);
    element(fragment.root_element(), base, mode)
}

pub(crate) fn element(root: ElementRef<'_>, base: &Url, mode: Mode) -> Option<Sanitized> {
    let mut children = Vec::new();
    convert_children(root, base, mode, 0, &mut children)?;
    let mut children = normalize_children(None, children);
    trim_block_edges(&mut children);
    let mut next = 1;
    assign_ids(&mut children, &mut next);
    let mut texts = Vec::new();
    collect_block_texts(&children, &mut texts);
    let text = texts.join("\n\n");
    let has_image = children.iter().any(contains_image);
    let mut html = String::new();
    for child in &children {
        serialize(child, &mut html);
    }
    Some(Sanitized {
        html,
        text,
        has_image,
    })
}

fn convert_children(
    root: ElementRef<'_>,
    base: &Url,
    mode: Mode,
    depth: usize,
    out: &mut Vec<OutNode>,
) -> Option<()> {
    for child in root.children() {
        convert_node(child, base, mode, depth, out)?;
    }
    Some(())
}

fn convert_node(
    node: ego_tree::NodeRef<'_, Node>,
    base: &Url,
    mode: Mode,
    depth: usize,
    out: &mut Vec<OutNode>,
) -> Option<()> {
    match node.value() {
        Node::Text(text) => out.push(OutNode::Text(text.to_string())),
        Node::Element(_) => {
            let element = ElementRef::wrap(node)?;
            let tag = element.value().name();
            let next_depth = depth + 1;
            if next_depth > MAX_DOM_DEPTH {
                return None;
            }
            if removed(element, mode) {
                return Some(());
            }
            if tag == "picture" {
                return convert_children(element, base, mode, next_depth, out);
            }
            if tag == "pre" {
                out.push(OutNode::Element(pre(element)));
                return Some(());
            }
            if let Some(tag) = allowed_tag(tag) {
                let mut converted = Element::new(tag);
                converted.attrs = attributes(element, tag, base);
                if tag == "img" {
                    out.push(OutNode::Element(converted));
                    return Some(());
                }
                convert_children(element, base, mode, next_depth, &mut converted.children)?;
                out.push(OutNode::Element(converted));
                return Some(());
            }
            return convert_children(element, base, mode, next_depth, out);
        }
        _ => {}
    }
    Some(())
}

fn allowed_tag(tag: &str) -> Option<&'static str> {
    ALLOWED_TAGS.iter().copied().find(|allowed| *allowed == tag)
}

fn is_block(tag: &str) -> bool {
    BLOCK_TAGS.contains(&tag)
}

fn removed(element: ElementRef<'_>, mode: Mode) -> bool {
    let tag = element.value().name();
    if REMOVED_TAGS.contains(&tag) || hidden(element) {
        return true;
    }
    if mode == Mode::Body && matches!(tag, "nav" | "footer") {
        return true;
    }
    chrome_class(element)
}

fn chrome_class(element: ElementRef<'_>) -> bool {
    const TOKENS: &[&str] = &[
        "advert",
        "advertisement",
        "author-box",
        "byline",
        "comments",
        "cookie-consent",
        "newsletter",
        "newsletter-form",
        "newsletter-signup",
        "related-posts",
        "share-buttons",
        "social-share",
        "sponsored",
        "subscribe-widget",
        "subscription-widget",
        "subscription-widget-wrap",
    ];
    ["class", "id"].into_iter().any(|name| {
        element.attr(name).is_some_and(|value| {
            value
                .split_whitespace()
                .any(|token| TOKENS.contains(&token.to_ascii_lowercase().as_str()))
        })
    })
}

fn hidden(element: ElementRef<'_>) -> bool {
    if element.attr("hidden").is_some()
        || element.attr("inert").is_some()
        || element
            .attr("aria-hidden")
            .is_some_and(|value| value.eq_ignore_ascii_case("true"))
    {
        return true;
    }
    element
        .attr("style")
        .unwrap_or_default()
        .split(';')
        .filter_map(|declaration| declaration.split_once(':'))
        .any(|(name, value)| {
            let name = name.trim();
            let value = value.trim().to_ascii_lowercase();
            (name.eq_ignore_ascii_case("display") && value == "none")
                || (name.eq_ignore_ascii_case("visibility") && value == "hidden")
        })
}

fn attributes(element: ElementRef<'_>, tag: &str, base: &Url) -> Vec<(&'static str, String)> {
    let mut attrs = Vec::new();
    match tag {
        "a" => {
            if let Some(href) = element
                .attr("href")
                .and_then(|value| resolve(base, value, true))
            {
                attrs.push(("href", href.to_string()));
            }
            if let Some(title) = element
                .attr("title")
                .filter(|value| !value.trim().is_empty())
            {
                attrs.push(("title", title.trim().to_owned()));
            }
        }
        "img" => {
            if let Some(src) = image_src(element, base) {
                attrs.push(("src", src.to_string()));
            }
            if let Some(alt) = element.attr("alt") {
                attrs.push(("alt", alt.to_owned()));
            }
            if let Some(title) = element
                .attr("title")
                .filter(|value| !value.trim().is_empty())
            {
                attrs.push(("title", title.trim().to_owned()));
            }
        }
        "code" => {
            if let Some(class) = language_class(element.attr("class")) {
                attrs.push(("class", class));
            }
        }
        "time" => {
            if let Some(datetime) = element
                .attr("datetime")
                .filter(|value| !value.trim().is_empty())
            {
                attrs.push(("datetime", datetime.trim().to_owned()));
            }
        }
        "td" | "th" => {
            for name in ["colspan", "rowspan"] {
                if let Some(span) = element
                    .attr(name)
                    .and_then(|value| value.trim().parse::<u32>().ok())
                    .filter(|span| *span > 0)
                {
                    attrs.push((name, span.to_string()));
                }
            }
        }
        _ => {}
    }
    attrs
}

fn language_class(class: Option<&str>) -> Option<String> {
    let tokens = class?
        .split_whitespace()
        .filter(|token| token.starts_with("language-") && token.len() > "language-".len())
        .collect::<Vec<_>>();
    (!tokens.is_empty()).then(|| tokens.join(" "))
}

fn image_src(element: ElementRef<'_>, base: &Url) -> Option<Url> {
    let mut candidates = Vec::new();
    for name in [
        "data-src",
        "data-lazy-src",
        "data-original",
        "data-url",
        "data-lazy",
        "data-actualsrc",
    ] {
        if let Some(value) = element.attr(name) {
            candidates.push((value.to_owned(), true));
        }
    }
    for name in ["data-srcset", "srcset"] {
        if let Some(value) = element.attr(name) {
            if let Some(candidate) = value
                .split(',')
                .filter_map(|item| item.split_whitespace().next())
                .next()
            {
                candidates.push((candidate.to_owned(), true));
            }
        }
    }
    if let Some(value) = element.attr("src") {
        candidates.push((value.to_owned(), false));
    }
    for (value, lazy) in candidates {
        let Some(src) = resolve(base, &value, false) else {
            continue;
        };
        if tracking_image(element, &src, lazy) {
            continue;
        }
        return Some(src);
    }
    None
}

fn tracking_image(element: ElementRef<'_>, src: &Url, lazy: bool) -> bool {
    let hints = format!(
        "{} {} {}",
        src.as_str(),
        element.attr("class").unwrap_or_default(),
        element.attr("id").unwrap_or_default()
    )
    .to_ascii_lowercase();
    if [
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
    {
        return true;
    }
    if lazy {
        return false;
    }
    if element.attr("src").is_none_or(|value| {
        let value = value.trim();
        value.is_empty() || value.to_ascii_lowercase().starts_with("data:")
    }) {
        return true;
    }
    let tiny = |value: &str| {
        value
            .trim()
            .trim_end_matches("px")
            .parse::<u32>()
            .is_ok_and(|pixels| (1..=2).contains(&pixels))
    };
    ["width", "height"].iter().any(|dimension| {
        element.attr(dimension).is_some_and(tiny)
            || element
                .attr("style")
                .unwrap_or_default()
                .split(';')
                .filter_map(|declaration| declaration.split_once(':'))
                .any(|(name, value)| name.trim().eq_ignore_ascii_case(dimension) && tiny(value))
    })
}

fn pre(element: ElementRef<'_>) -> Element {
    let mut out = Element::new("pre");
    let language = element
        .select(&select("code"))
        .next()
        .and_then(|code| language_class(code.attr("class")))
        .or_else(|| language_class(element.attr("class")));
    let text = pre_text(element).trim_matches('\n').to_owned();
    let mut code = Element::new("code");
    if let Some(language) = language {
        code.attrs.push(("class", language));
    }
    if !text.is_empty() {
        code.children.push(OutNode::Text(text));
    }
    out.children.push(OutNode::Element(code));
    out
}

fn pre_text(element: ElementRef<'_>) -> String {
    let mut out = String::new();
    for child in element.children() {
        match child.value() {
            Node::Text(text) => out.push_str(text),
            Node::Element(_) => {
                let Some(child) = ElementRef::wrap(child) else {
                    continue;
                };
                if removed(child, Mode::Content) {
                    continue;
                }
                let tag = child.value().name();
                if tag == "br" {
                    out.push('\n');
                    continue;
                }
                let line = is_block(tag)
                    || matches!(
                        tag,
                        "div" | "section" | "article" | "main" | "header" | "footer"
                    );
                if line && !out.is_empty() && !out.ends_with('\n') {
                    out.push('\n');
                }
                let text = pre_text(child);
                out.push_str(&text);
                if line && !text.is_empty() && !text.ends_with('\n') {
                    out.push('\n');
                }
            }
            _ => {}
        }
    }
    out
}

fn normalize_children(parent: Option<&'static str>, children: Vec<OutNode>) -> Vec<OutNode> {
    if !is_block_context(parent) {
        return normalize_inline_children(children);
    }
    let wrap_loose = parent.is_none_or(|tag| {
        !TEXT_LEAF_TAGS.contains(&tag)
            && !matches!(
                tag,
                "ul" | "ol" | "table" | "thead" | "tbody" | "tfoot" | "tr" | "dl"
            )
    });
    let mut result = Vec::new();
    let mut inline = Vec::new();
    for child in children {
        let block = matches!(&child, OutNode::Element(element) if is_block(element.tag));
        if block {
            flush_inline(&mut inline, &mut result, wrap_loose, parent);
            let OutNode::Element(element) = child else {
                unreachable!();
            };
            result.extend(normalize_element(element));
        } else {
            let normalized = normalize_inline_node(child);
            inline.extend(normalized);
        }
    }
    flush_inline(&mut inline, &mut result, wrap_loose, parent);
    result
}

fn is_block_context(parent: Option<&str>) -> bool {
    parent.is_none_or(|tag| is_block(tag) || tag == "pre")
}

fn normalize_inline_children(children: Vec<OutNode>) -> Vec<OutNode> {
    children
        .into_iter()
        .flat_map(normalize_inline_node)
        .collect()
}

fn normalize_inline_node(node: OutNode) -> Vec<OutNode> {
    match node {
        OutNode::Text(_) => vec![node],
        OutNode::Element(element) => {
            if is_block(element.tag) || element.tag == "pre" {
                return vec![OutNode::Element(element)];
            }
            let mut element = element;
            element.children = normalize_children(Some(element.tag), element.children);
            vec![OutNode::Element(element)]
        }
    }
}

fn flush_inline(
    inline: &mut Vec<OutNode>,
    result: &mut Vec<OutNode>,
    wrap_loose: bool,
    parent: Option<&'static str>,
) {
    if inline.is_empty() {
        return;
    }
    if !wrap_loose {
        result.extend(std::mem::take(inline));
        return;
    }
    let segments = split_br_runs(std::mem::take(inline));
    for segment in segments {
        if segment.is_empty() {
            continue;
        }
        if !segment_has_text(&segment) {
            result.extend(segment);
            continue;
        }
        if CONTAINER_TAGS.contains(&parent.unwrap_or_default()) {
            result.push(OutNode::Element(Element {
                tag: parent.unwrap(),
                attrs: Vec::new(),
                children: segment,
            }));
        } else {
            let mut paragraph = Element::new("p");
            paragraph.children = segment;
            result.push(OutNode::Element(paragraph));
        }
    }
}

fn normalize_element(mut element: Element) -> Vec<OutNode> {
    if element.tag == "pre" {
        return vec![OutNode::Element(element)];
    }
    let tag = element.tag;
    let children = normalize_children(Some(tag), std::mem::take(&mut element.children));
    if CONTAINER_TAGS.contains(&tag) {
        let segments = split_br_runs(children);
        if segments.len() > 1 {
            // Splitting a text block on double line breaks produces sibling paragraphs.
            let mut result = Vec::new();
            for (index, segment) in segments.into_iter().enumerate() {
                let mut part = Element::new(if index == 0 { tag } else { "p" });
                part.attrs = element.attrs.clone();
                part.children = segment;
                result.push(OutNode::Element(part));
            }
            return result;
        }
        element.children = segments.into_iter().next().unwrap_or_default();
        return vec![OutNode::Element(element)];
    }
    element.children = if TEXT_LEAF_TAGS.contains(&tag) {
        split_inline_segments_with_blocks(children)
    } else {
        children
    };
    vec![OutNode::Element(element)]
}

fn split_inline_segments_with_blocks(nodes: Vec<OutNode>) -> Vec<OutNode> {
    // Keep nested block elements in place; turn any inline run on double line
    // breaks into paragraph children without wrapping ordinary direct text.
    let mut result = Vec::new();
    let mut inline = Vec::new();
    let flush = |inline: &mut Vec<OutNode>, result: &mut Vec<OutNode>| {
        if inline.is_empty() {
            return;
        }
        let segments = split_br_runs(std::mem::take(inline));
        let split = segments.len() > 1;
        for segment in segments {
            if segment.is_empty() {
                continue;
            }
            if !split {
                result.extend(segment);
            } else {
                let mut paragraph = Element::new("p");
                paragraph.children = segment;
                result.push(OutNode::Element(paragraph));
            }
        }
    };
    for node in nodes {
        if matches!(&node, OutNode::Element(element) if is_block(element.tag)) {
            flush(&mut inline, &mut result);
            result.push(node);
        } else {
            inline.push(node);
        }
    }
    flush(&mut inline, &mut result);
    result
}

fn split_br_runs(nodes: Vec<OutNode>) -> Vec<Vec<OutNode>> {
    let mut segments = Vec::new();
    let mut current = Vec::new();
    let mut pending = VecDeque::from(nodes);
    while let Some(node) = pending.pop_front() {
        if is_br(&node) {
            let mut run = vec![node];
            let mut breaks = 1;
            while let Some(next) = pending.front() {
                if is_br(next) {
                    breaks += 1;
                    run.push(pending.pop_front().unwrap());
                } else if is_whitespace(next) {
                    run.push(pending.pop_front().unwrap());
                } else {
                    break;
                }
            }
            if breaks >= 2 {
                if segment_visible(&current) {
                    segments.push(std::mem::take(&mut current));
                } else {
                    current.clear();
                }
            } else {
                current.extend(run);
            }
        } else {
            current.push(node);
        }
    }
    if segment_visible(&current) {
        segments.push(current);
    }
    if segments.is_empty() {
        vec![Vec::new()]
    } else {
        segments
    }
}

fn is_br(node: &OutNode) -> bool {
    matches!(node, OutNode::Element(element) if element.tag == "br")
}

fn is_whitespace(node: &OutNode) -> bool {
    matches!(node, OutNode::Text(text) if text.trim().is_empty())
}

fn segment_visible(nodes: &[OutNode]) -> bool {
    nodes.iter().any(|node| match node {
        OutNode::Text(text) => !text.trim().is_empty(),
        OutNode::Element(element) => element.tag == "img" || segment_visible(&element.children),
    })
}

fn segment_has_text(nodes: &[OutNode]) -> bool {
    nodes.iter().any(|node| match node {
        OutNode::Text(text) => !text.trim().is_empty(),
        OutNode::Element(element) => {
            element.tag != "img" && element.tag != "br" && segment_has_text(&element.children)
        }
    })
}

fn trim_block_edges(nodes: &mut [OutNode]) {
    for node in nodes {
        let OutNode::Element(element) = node else {
            continue;
        };
        trim_block_edges(&mut element.children);
        if TEXT_LEAF_TAGS.contains(&element.tag) {
            trim_first(&mut element.children);
            trim_last(&mut element.children);
            element
                .children
                .retain(|child| !matches!(child, OutNode::Text(text) if text.is_empty()));
        }
    }
}

fn trim_first(nodes: &mut [OutNode]) -> bool {
    for node in nodes {
        match node {
            OutNode::Text(text) if text.trim().is_empty() => {
                text.clear();
            }
            OutNode::Text(text) => {
                let trimmed = text.trim_start().to_owned();
                *text = trimmed;
                return !text.is_empty();
            }
            OutNode::Element(element) if is_block(element.tag) => return false,
            OutNode::Element(element) => {
                if trim_first(&mut element.children) {
                    return true;
                }
            }
        }
    }
    false
}

fn trim_last(nodes: &mut [OutNode]) -> bool {
    for node in nodes.iter_mut().rev() {
        match node {
            OutNode::Text(text) if text.trim().is_empty() => {
                text.clear();
            }
            OutNode::Text(text) => {
                let trimmed = text.trim_end().to_owned();
                *text = trimmed;
                return !text.is_empty();
            }
            OutNode::Element(element) if is_block(element.tag) => return false,
            OutNode::Element(element) => {
                if trim_last(&mut element.children) {
                    return true;
                }
            }
        }
    }
    false
}

fn assign_ids(nodes: &mut [OutNode], next: &mut u32) {
    for node in nodes {
        let OutNode::Element(element) = node else {
            continue;
        };
        let eligible = match element.tag {
            "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "pre" | "figcaption" | "dt" | "dd" => {
                element_visible(element)
            }
            "li" | "td" | "th" => own_visible(element),
            _ => false,
        };
        if eligible
            && !element
                .attrs
                .iter()
                .any(|(name, _)| *name == "data-text-block")
        {
            element.attrs.push(("data-text-block", format!("b{next}")));
            *next += 1;
        }
        assign_ids(&mut element.children, next);
    }
}

fn element_visible(element: &Element) -> bool {
    match element.tag {
        "img" => true,
        "br" | "hr" => false,
        _ => element.children.iter().any(node_visible),
    }
}

fn node_visible(node: &OutNode) -> bool {
    match node {
        OutNode::Text(text) => !text.trim().is_empty(),
        OutNode::Element(element) => element_visible(element),
    }
}

fn own_visible(element: &Element) -> bool {
    element.children.iter().any(|node| match node {
        OutNode::Text(text) => !text.trim().is_empty(),
        OutNode::Element(child) if is_block(child.tag) => false,
        OutNode::Element(child) => child.tag == "img" || element_visible(child),
    })
}

fn collect_block_texts(nodes: &[OutNode], out: &mut Vec<String>) {
    for node in nodes {
        let OutNode::Element(element) = node else {
            continue;
        };
        if element
            .attrs
            .iter()
            .any(|(name, _)| *name == "data-text-block")
        {
            let raw = own_text(element);
            let text = if element.tag == "pre" {
                raw.trim_matches('\n').to_owned()
            } else {
                raw.split_whitespace().collect::<Vec<_>>().join(" ")
            };
            if !text.is_empty() {
                out.push(text);
            }
        }
        collect_block_texts(&element.children, out);
    }
}

fn own_text(element: &Element) -> String {
    fn collect(nodes: &[OutNode], out: &mut String) {
        for node in nodes {
            match node {
                OutNode::Text(text) => out.push_str(text),
                OutNode::Element(element) => {
                    if element
                        .attrs
                        .iter()
                        .any(|(name, _)| *name == "data-text-block")
                    {
                        continue;
                    }
                    if element.tag == "br" {
                        out.push('\n');
                    } else {
                        collect(&element.children, out);
                    }
                }
            }
        }
    }
    let mut out = String::new();
    collect(&element.children, &mut out);
    out
}

fn contains_image(node: &OutNode) -> bool {
    match node {
        OutNode::Text(_) => false,
        OutNode::Element(element) => {
            element.tag == "img" || element.children.iter().any(contains_image)
        }
    }
}

fn serialize(node: &OutNode, output: &mut String) {
    match node {
        OutNode::Text(text) => escape(output, text),
        OutNode::Element(element) => {
            output.push('<');
            output.push_str(element.tag);
            for (name, value) in &element.attrs {
                attr(output, name, value);
            }
            output.push('>');
            if matches!(element.tag, "br" | "hr" | "img") {
                return;
            }
            for child in &element.children {
                serialize(child, output);
            }
            output.push_str("</");
            output.push_str(element.tag);
            output.push('>');
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(source: &str) -> Sanitized {
        html(
            source,
            &Url::parse("https://example.test/posts/one").unwrap(),
            Mode::Content,
        )
        .unwrap()
    }

    #[test]
    fn sanitizes_unsafe_markup_and_attributes() {
        let result = run(r#"<article class="entry" style="border: 1px">
            <script>alert(1)</script><style>p { color: red }</style>
            <p id="x" onclick="bad()" style="color: red">Hello <a href="/next" target="_blank" title=" Next ">world</a>
            <img src="/image.png" onerror="bad()" alt="An image"></p>
            <form><input value="password"><button>Send</button></form>
            <div hidden>Hidden text</div><p aria-hidden="true">Also hidden</p>
            <p><picture><source srcset="/big.webp"><img src="/small.jpg" alt="Photo"></picture></p>
            <p><img src="data:image/gif;base64,AAAA" width="1" height="1" data-src="https://cdn.test/real.png" alt="Lazy"></p>
            <p><img src="/pixel.gif" width="1" height="1" alt=""><img src="/photo.jpg" width="400"></p>
            <a href="javascript:alert(1)">Unsafe link</a>
            <a href="mailto:reader@example.test">Mail</a>
        </article>"#);
        assert!(!result.html.contains("script"));
        assert!(!result.html.contains("alert"));
        assert!(!result.html.contains("onclick"));
        assert!(!result.html.contains("style="));
        assert!(!result.html.contains("class="));
        assert!(!result.html.contains("id="));
        assert!(!result.html.contains("password"));
        assert!(!result.html.contains("Hidden text"));
        assert!(!result.html.contains("Also hidden"));
        assert!(!result.html.contains("pixel.gif"));
        assert!(result
            .html
            .contains(r#"src="https://example.test/small.jpg""#));
        assert!(!result.html.contains("javascript:"));
        assert!(result
            .html
            .contains(r#"<a href="https://example.test/next" title="Next">world</a>"#));
        assert!(result
            .html
            .contains(r#"<img src="https://example.test/image.png" alt="An image">"#));
        assert!(result.html.contains(r#"src="https://cdn.test/real.png""#));
        assert!(result
            .html
            .contains(r#"src="https://example.test/photo.jpg""#));
        assert!(result.html.contains(r#"href="mailto:reader@example.test""#));
        assert!(result.text.contains("Unsafe link"));
    }

    #[test]
    fn wraps_loose_text_splits_breaks_and_assigns_text_blocks() {
        let result = run(
            r#"<article><div>First paragraph.<br><br>Second <b>paragraph</b>.</div>
            <h2>Heading</h2>
            <ul><li>Parent<ul><li>Nested</li></ul></li><li><p>Para one.</p><p>Para two.</p></li></ul>
            <dl><dt>Term</dt><dd>Definition</dd></dl>
            <pre class="language-rust"><div>let x = 1;</div><div>let y = 2;</div></pre>
            <figure><img src="/chart.png" alt="Chart"><figcaption>A chart.</figcaption></figure>
            <table><tr><th colspan="2">Header</th></tr><tr><td>One</td><td>Two</td></tr></table>
        </article>"#,
        );
        assert!(result
            .html
            .contains(r#"<p data-text-block="b1">First paragraph.</p><p data-text-block="b2">Second <b>paragraph</b>.</p>"#));
        assert!(result
            .html
            .contains(r#"<h2 data-text-block="b3">Heading</h2>"#));
        assert!(result.html.contains(
            r#"<li data-text-block="b4">Parent<ul><li data-text-block="b5">Nested</li></ul></li>"#
        ));
        assert!(result.html.contains(
            r#"<li><p data-text-block="b6">Para one.</p><p data-text-block="b7">Para two.</p></li>"#
        ));
        assert!(result.html.contains(
            r#"<dl><dt data-text-block="b8">Term</dt><dd data-text-block="b9">Definition</dd></dl>"#
        ));
        assert!(result
            .html
            .contains(r#"<pre data-text-block="b10"><code class="language-rust">let x = 1;&#10;"#)
            || result
                .html
                .contains("<pre data-text-block=\"b10\"><code class=\"language-rust\">let x = 1;\nlet y = 2;</code></pre>"));
        assert!(result
            .html
            .contains(r#"<figure><img src="https://example.test/chart.png" alt="Chart"><figcaption data-text-block="b11">A chart.</figcaption></figure>"#));
        assert!(result
            .html
            .contains(r#"<th colspan="2" data-text-block="b12">Header</th>"#));
        assert!(result
            .html
            .contains(r#"<td data-text-block="b13">One</td>"#));
        assert!(result.html.contains("let x = 1;\nlet y = 2;"));
        assert!(result.text.contains("Parent\n\nNested"));
        assert!(!result.text.contains("ParentNested"));
    }

    #[test]
    fn body_fallback_removes_navigation_and_footer() {
        let fragment = Html::parse_document(
            "<body><nav>Navigation</nav><p>Body text.</p><footer>Footer</footer></body>",
        );
        let body = fragment.select(&select("body")).next().unwrap();
        let result = element(
            body,
            &Url::parse("https://example.test/").unwrap(),
            Mode::Body,
        )
        .unwrap();
        assert!(result.html.contains("Body text."));
        assert!(!result.html.contains("Navigation"));
        assert!(!result.html.contains("Footer"));
    }

    #[test]
    fn rejects_excessively_deep_content() {
        let mut markup = String::new();
        for _ in 0..300 {
            markup.push_str("<div>");
        }
        markup.push_str("deep");
        for _ in 0..300 {
            markup.push_str("</div>");
        }
        assert!(html(
            &markup,
            &Url::parse("https://example.test/").unwrap(),
            Mode::Content
        )
        .is_none());
    }
}
