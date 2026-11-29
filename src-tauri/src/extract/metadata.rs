use super::{resolve, select};
use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use scraper::Html;
use serde_json::Value;
use std::collections::HashSet;
use url::Url;

pub struct Metadata {
    pub title: String,
    pub description: String,
    pub authors: Vec<String>,
    pub publisher: String,
    pub canonical_url: String,
    pub published_at: Option<String>,
    pub modified_at: Option<String>,
    pub language: String,
    pub tags: Vec<String>,
}

impl Metadata {
    pub fn read(page: &Html, base: &Url) -> Self {
        let content = |selector| attributes(page, selector, "content");
        let json: Vec<Value> = page
            .select(&select("script[type='application/ld+json']"))
            .filter_map(|element| serde_json::from_str(&element.text().collect::<String>()).ok())
            .collect();
        let mut entities = Vec::new();
        for value in &json {
            collect_entities(value, &mut entities);
        }
        let article_types = [
            "Article",
            "NewsArticle",
            "BlogPosting",
            "Report",
            "ScholarlyArticle",
            "TechArticle",
            "WebPage",
        ];
        let is_article = |entity: &Value| {
            strings(&entity["@type"])
                .iter()
                .any(|name| article_types.contains(&name.as_str()))
        };
        entities.sort_by_key(|entity| !is_article(entity));
        let ld = |key: &str| {
            entities
                .iter()
                .flat_map(|entity| strings(&entity[key]))
                .collect::<Vec<_>>()
        };
        let headlines = entities
            .iter()
            .filter(|entity| is_article(entity))
            .flat_map(|entity| {
                strings(&entity["headline"])
                    .into_iter()
                    .chain(strings(&entity["name"]))
            })
            .collect();
        let meta_authors = content("meta[name='author'], meta[property='article:author']");
        let tags = first_group([
            split_values(ld("keywords")),
            split_values(content(
                "meta[name='keywords'], meta[property='article:tag']",
            )),
        ]);
        let canonical_url = attributes(page, "link[rel~='canonical']", "href")
            .into_iter()
            .chain(content("meta[property='og:url']"))
            .find_map(|value| resolve(base, &value, false))
            .unwrap_or_else(|| base.clone())
            .to_string();
        let published_at = ld("datePublished")
            .into_iter()
            .chain(content("meta[property='article:published_time']"))
            .chain(content("meta[name='date']"))
            .chain(attributes(page, "time[datetime]", "datetime"))
            .find_map(|value| parse_time(&value));
        let modified_at = ld("dateModified")
            .into_iter()
            .chain(content("meta[property='article:modified_time']"))
            .find_map(|value| parse_time(&value));
        Self {
            title: first([
                headlines,
                ld("headline"),
                content("meta[property='og:title']"),
                content("meta[name='twitter:title']"),
                text(page, "title"),
                text(page, "h1"),
            ]),
            description: first([
                ld("description"),
                content("meta[property='og:description']"),
                content("meta[name='twitter:description']"),
                content("meta[name='description']"),
            ]),
            authors: first_group([
                ld("author"),
                split_values(meta_authors),
                text(page, "[rel='author'], [itemprop='author'], .byline"),
            ]),
            publisher: first([
                ld("publisher"),
                content("meta[property='og:site_name']"),
                content("meta[name='application-name']"),
            ]),
            canonical_url,
            published_at,
            modified_at,
            language: first([
                attributes(page, "html[lang]", "lang"),
                content("meta[property='og:locale']"),
            ]),
            tags,
        }
    }
}

fn collect_entities<'a>(value: &'a Value, entities: &mut Vec<&'a Value>) {
    match value {
        Value::Array(items) => {
            for item in items {
                collect_entities(item, entities);
            }
        }
        Value::Object(_) => {
            if value.get("@type").is_some() || value.get("headline").is_some() {
                entities.push(value);
            }
            if let Some(graph) = value.get("@graph") {
                collect_entities(graph, entities);
            }
        }
        _ => {}
    }
}

fn strings(value: &Value) -> Vec<String> {
    match value {
        Value::String(value) => vec![value.trim().to_owned()],
        Value::Array(items) => items.iter().flat_map(strings).collect(),
        Value::Object(_) => strings(&value["name"]),
        _ => Vec::new(),
    }
}

fn attributes(page: &Html, selector: &str, attribute: &str) -> Vec<String> {
    page.select(&select(selector))
        .filter_map(|element| element.attr(attribute))
        .map(|value| value.trim().to_owned())
        .collect()
}

fn text(page: &Html, selector: &str) -> Vec<String> {
    page.select(&select(selector))
        .map(|element| element.text().collect::<String>().trim().to_owned())
        .collect()
}

fn first<const N: usize>(groups: [Vec<String>; N]) -> String {
    groups
        .into_iter()
        .flatten()
        .find(|value| !value.is_empty())
        .unwrap_or_default()
}

fn first_group<const N: usize>(groups: [Vec<String>; N]) -> Vec<String> {
    for mut group in groups {
        let mut seen = HashSet::new();
        group.retain(|value| !value.is_empty() && seen.insert(value.to_lowercase()));
        if !group.is_empty() {
            return group;
        }
    }
    Vec::new()
}

fn split_values(values: Vec<String>) -> Vec<String> {
    values
        .iter()
        .flat_map(|value| value.split([',', ';']))
        .map(|value| value.trim().to_owned())
        .collect()
}

fn parse_time(value: &str) -> Option<String> {
    let timestamp = DateTime::parse_from_rfc3339(value)
        .map(|time| time.with_timezone(&Utc))
        .or_else(|_| DateTime::parse_from_rfc2822(value).map(|time| time.with_timezone(&Utc)))
        .ok()
        .or_else(|| {
            ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%dT%H:%M:%S%.f"]
                .iter()
                .find_map(|format| NaiveDateTime::parse_from_str(value, format).ok())
                .map(|time| time.and_utc())
        })
        .or_else(|| {
            NaiveDate::parse_from_str(value, "%Y-%m-%d")
                .ok()?
                .and_hms_opt(0, 0, 0)
                .map(|time| time.and_utc())
        });
    timestamp.map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true))
}
