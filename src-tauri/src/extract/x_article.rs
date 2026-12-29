use super::{
    attr, escape,
    metadata::{normalize, usable},
    select,
};
use scraper::{ElementRef, Html};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::fmt::Write;

pub(super) fn body(page: &Html, id: &str) -> Option<String> {
    for script in page.select(&select("script")) {
        let source = script.text().collect::<String>();
        for literal in source.split("kind:\"Result.Ok\",value:").skip(1) {
            let Some(encoded) = serde_json::Deserializer::from_str(literal.trim_start())
                .into_iter::<String>()
                .next()
                .and_then(Result::ok)
            else {
                continue;
            };
            let Ok(payload) = serde_json::from_str::<Value>(&encoded) else {
                continue;
            };
            let tweet = &payload["data"]["tweet_result_by_rest_id"];
            if tweet["rest_id"].as_str() != Some(id) {
                continue;
            }
            let article = &tweet["result"]["article"]["article_results"]["result"];
            if article["__typename"] == "ArticleEntity" {
                if let Some(html) = render(article) {
                    return Some(html);
                }
            }
        }
    }
    None
}

pub(super) fn rendered_body<'a>(page: &'a Html) -> Option<ElementRef<'a>> {
    page.select(&select(".x-article-body"))
        .max_by_key(|element| element.text().collect::<String>().len())
        .or_else(|| {
            page.select(&select("[data-article-part='body']"))
                .max_by_key(|element| element.text().collect::<String>().len())
        })
}

pub(super) fn rendered_title(page: &Html) -> Option<String> {
    let element = page.select(&select("[data-article-part='title']")).next()?;
    let title = normalize(&element.text().collect::<String>());
    usable(&title).then_some(title)
}

#[derive(Deserialize)]
struct Range {
    offset: usize,
    length: usize,
    #[serde(default)]
    style: String,
    #[serde(default)]
    key: Option<u64>,
}

impl Range {
    fn contains(&self, start: usize, end: usize) -> bool {
        self.offset <= start && end <= self.offset.saturating_add(self.length)
    }
}

#[derive(Deserialize)]
struct ArticleBlock {
    #[serde(rename = "type")]
    kind: String,
    text: String,
    #[serde(default)]
    inline_style_ranges: Vec<Range>,
    #[serde(default)]
    entity_ranges: Vec<Range>,
}

fn entity<'a>(state: &'a Value, range: &Range) -> Option<&'a Value> {
    let key = range.key?.to_string();
    state["entity_map"]
        .as_array()?
        .iter()
        .find(|entry| entry["key"].as_str() == Some(&key))
        .map(|entry| &entry["value"])
}

fn render(article: &Value) -> Option<String> {
    let state = &article["content_state"];
    let blocks: Vec<ArticleBlock> = serde_json::from_value(state["blocks"].clone()).ok()?;
    let mut html = String::new();
    let mut list = None;
    for block in blocks {
        let (tag, next_list) = match block.kind.as_str() {
            "ordered-list-item" => ("li", Some("ol")),
            "unordered-list-item" => ("li", Some("ul")),
            "header-one" => ("h2", None),
            "header-two" => ("h3", None),
            "header-three" => ("h4", None),
            "blockquote" => ("blockquote", None),
            "code-block" => ("pre", None),
            _ => ("p", None),
        };
        if next_list != list {
            if let Some(tag) = list {
                let _ = write!(html, "</{tag}>");
            }
            if let Some(tag) = next_list {
                let _ = write!(html, "<{tag}>");
            }
            list = next_list;
        }
        if block.kind == "atomic" {
            for entry in block
                .entity_ranges
                .iter()
                .filter_map(|range| entity(state, range))
            {
                match entry["type"].as_str() {
                    Some("DIVIDER") => html.push_str("<hr>"),
                    Some("MEDIA") => render_media(&mut html, article, entry),
                    _ => {}
                }
            }
        } else if !block.text.trim().is_empty() {
            let _ = write!(html, "<{tag}>");
            render_text(&mut html, state, &block);
            let _ = write!(html, "</{tag}>");
        }
    }
    if let Some(tag) = list {
        let _ = write!(html, "</{tag}>");
    }
    (!html.is_empty()).then_some(html)
}

fn render_text(html: &mut String, state: &Value, block: &ArticleBlock) {
    let mut breaks = BTreeSet::new();
    for range in block.inline_style_ranges.iter().chain(&block.entity_ranges) {
        breaks.insert(range.offset);
        breaks.insert(range.offset.saturating_add(range.length));
    }
    let mut start = (0, 0);
    let mut offset = 0;
    // X ranges use UTF-16 offsets. Split only on Rust character boundaries.
    for (byte, ch) in block
        .text
        .char_indices()
        .chain(std::iter::once((block.text.len(), '\0')))
    {
        if byte > start.0 && (byte == block.text.len() || breaks.contains(&offset)) {
            let link = block.entity_ranges.iter().find_map(|range| {
                if !range.contains(start.1, offset) {
                    return None;
                }
                let entry = entity(state, range)?;
                (entry["type"] == "LINK")
                    .then(|| entry["data"]["url"].as_str())
                    .flatten()
            });
            let marked = |style| {
                block
                    .inline_style_ranges
                    .iter()
                    .any(|range| range.style == style && range.contains(start.1, offset))
            };
            let bold = marked("Bold");
            let italic = marked("Italic");
            if let Some(url) = link {
                html.push_str("<a");
                attr(html, "href", url);
                html.push('>');
            }
            if bold {
                html.push_str("<strong>");
            }
            if italic {
                html.push_str("<em>");
            }
            escape(html, &block.text[start.0..byte]);
            if italic {
                html.push_str("</em>");
            }
            if bold {
                html.push_str("</strong>");
            }
            if link.is_some() {
                html.push_str("</a>");
            }
            start = (byte, offset);
        }
        offset += ch.len_utf16();
    }
}

fn render_media(html: &mut String, article: &Value, entity: &Value) {
    let Some(items) = entity["data"]["media_items"].as_array() else {
        return;
    };
    let Some(media) = article["media_entities"].as_array() else {
        return;
    };
    for item in items {
        let Some(id) = item["media_id"].as_str() else {
            continue;
        };
        let Some(image) = media
            .iter()
            .find(|entry| entry["media_id"].as_str() == Some(id))
        else {
            continue;
        };
        if let Some(url) = image["media_info"]["original_img_url"].as_str() {
            html.push_str("<img");
            attr(html, "src", url);
            html.push('>');
        }
    }
}
