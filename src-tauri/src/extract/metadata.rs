use super::{resolve, select};
use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use scraper::{ElementRef, Html};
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
    pub article_entity: bool,
}

impl Metadata {
    pub fn structured(page: &Html) -> Vec<Value> {
        page.select(&select("script[type='application/ld+json']"))
            .filter_map(|element| serde_json::from_str(&element.text().collect::<String>()).ok())
            .collect()
    }

    pub fn read(page: &Html, root: ElementRef<'_>, base: &Url, json: &[Value]) -> Self {
        let content = |selector| attributes(page, selector, "content");
        let scopes = || std::iter::once(root).chain(root.ancestors().filter_map(ElementRef::wrap));
        let scope = scopes()
            .find(|element| element.value().name() == "article")
            .or_else(|| {
                scopes().find(|element| {
                    element.value().name() == "main" || element.attr("role") == Some("main")
                })
            })
            .unwrap_or(root);
        let headline = scoped_text(scope, "h1");
        let mut entities = Vec::new();
        for value in json {
            collect_entities(value, &mut entities);
        }
        let canonical = attributes(page, "link[rel~='canonical']", "href")
            .into_iter()
            .chain(content("meta[property='og:url']"))
            .find_map(|value| resolve(base, &value, false))
            .unwrap_or_else(|| base.clone());

        let mut article = None;
        let mut best_rank = 0;
        for entity in entities.into_iter().filter(|entity| is_article(entity)) {
            let urls = ["url", "mainEntityOfPage", "@id"]
                .into_iter()
                .flat_map(|key| {
                    strings(&entity[key])
                        .into_iter()
                        .chain(strings(entity[key].get("@id").unwrap_or(&Value::Null)))
                        .chain(strings(entity[key].get("url").unwrap_or(&Value::Null)))
                })
                .filter_map(|value| resolve(base, &value, false))
                .collect::<Vec<_>>();
            let same_page = urls.iter().any(|url| {
                let mut url = url.clone();
                url.set_fragment(None);
                [base, &canonical].iter().any(|reference| {
                    let mut reference = (*reference).clone();
                    reference.set_fragment(None);
                    url == reference
                })
            });
            let same_headline = strings(&entity["headline"]).iter().any(|value| {
                headline
                    .iter()
                    .any(|heading| normalize(value).eq_ignore_ascii_case(&normalize(heading)))
            });
            let rank = if same_page {
                3
            } else if same_headline {
                2
            } else if urls.is_empty() {
                1
            } else {
                0
            };
            if rank > best_rank {
                best_rank = rank;
                article = Some(entity);
            }
        }

        let ld = |key: &str| article.map_or_else(Vec::new, |entity| strings(&entity[key]));
        let meta_authors = content("meta[name='author'], meta[property='article:author']");
        let bylines = scoped_text(scope, "[rel~='author'], [itemprop='author'], .byline");
        let tags = first_group([
            split_values(ld("keywords")),
            split_values(content(
                "meta[name='keywords'], meta[property='article:tag']",
            )),
        ]);
        let published_at = ld("datePublished")
            .into_iter()
            .chain(content("meta[property='article:published_time']"))
            .chain(content("meta[name='date']"))
            .chain(
                scope
                    .select(&select(r#"time[itemprop~="datePublished"], time[pubdate]"#))
                    .filter(|element| within_article(scope, *element))
                    .filter_map(|element| element.attr("datetime").map(normalize)),
            )
            .find_map(|value| parse_time(&value));
        let modified_at = ld("dateModified")
            .into_iter()
            .chain(content("meta[property='article:modified_time']"))
            .find_map(|value| parse_time(&value));
        let title = first([
            ld("headline"),
            content("meta[property='og:title']"),
            content("meta[name='twitter:title']"),
            headline,
            scoped_text(page.root_element(), "title"),
            vec![hostname(base)],
        ]);
        let description = [
            ld("description"),
            content("meta[property='og:description']"),
            content("meta[name='twitter:description']"),
            content("meta[name='description']"),
        ]
        .into_iter()
        .flatten()
        .find_map(|value| description_text(&value, &title))
        .unwrap_or_default();
        Self {
            title,
            description,
            authors: first_group(
                [ld("author"), split_values(meta_authors), bylines]
                    .map(|values| values.into_iter().filter_map(author_name).collect()),
            ),
            publisher: first([
                ld("publisher"),
                content("meta[property='og:site_name']"),
                content("meta[name='application-name']"),
            ]),
            canonical_url: canonical.to_string(),
            published_at,
            modified_at,
            language: first([
                attributes(page, "html[lang]", "lang"),
                content("meta[property='og:locale']"),
            ]),
            tags,
            article_entity: article.is_some()
                || content("meta[property='og:type']")
                    .iter()
                    .any(|value| value.eq_ignore_ascii_case("article")),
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
            for key in ["@graph", "mainEntity"] {
                if let Some(child) = value.get(key) {
                    collect_entities(child, entities);
                }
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

fn is_article(entity: &Value) -> bool {
    strings(&entity["@type"]).iter().any(|name| {
        matches!(
            name.rsplit('/').next().unwrap_or(name),
            "Article"
                | "NewsArticle"
                | "BlogPosting"
                | "Report"
                | "ScholarlyArticle"
                | "TechArticle"
        )
    })
}

fn within_article(scope: ElementRef<'_>, element: ElementRef<'_>) -> bool {
    !element
        .ancestors()
        .take_while(|node| node.id() != scope.id())
        .filter_map(ElementRef::wrap)
        .any(|parent| {
            matches!(
                parent.value().name(),
                "nav" | "aside" | "footer" | "article"
            )
        })
}

fn scoped_text(scope: ElementRef<'_>, selector: &str) -> Vec<String> {
    scope
        .select(&select(selector))
        .filter(|element| within_article(scope, *element))
        .map(|element| normalize(&element.text().collect::<String>()))
        .collect()
}

pub(crate) fn author_name(value: String) -> Option<String> {
    let value = normalize(&value);
    let name = value
        .strip_prefix("By ")
        .or_else(|| value.strip_prefix("by "))
        .unwrap_or(&value);
    (usable(name) && Url::parse(name).is_err() && !name.starts_with('/')).then(|| name.to_owned())
}

pub(crate) fn hostname(url: &Url) -> String {
    url.host_str().map_or_else(String::new, |host| {
        host.strip_prefix("www.").unwrap_or(host).to_owned()
    })
}

pub(crate) fn normalize(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn usable(value: &str) -> bool {
    let value = value
        .trim()
        .trim_matches(|ch: char| ch.is_ascii_punctuation() || ch == '…')
        .trim();
    value.chars().any(char::is_alphanumeric)
        && !matches!(
            value.to_ascii_lowercase().as_str(),
            "untitled"
                | "loading"
                | "loading article"
                | "loading content"
                | "please wait"
                | "just a moment"
                | "enable javascript"
                | "null"
                | "undefined"
                | "n/a"
        )
}

pub(crate) fn description_text(value: &str, title: &str) -> Option<String> {
    let value = normalize(value);
    (usable(&value) && value.to_lowercase() != title.to_lowercase()).then_some(value)
}

fn first<const N: usize>(groups: [Vec<String>; N]) -> String {
    groups
        .into_iter()
        .flatten()
        .map(|value| normalize(&value))
        .find(|value| usable(value))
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
    let value = value.trim();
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
