pub mod highlights;
use crate::extract::{
    metadata::{author_name, description_text, hostname, normalize, usable},
    Extracted,
};
use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use rusqlite_migration::{Migrations, M};
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use uuid::Uuid;

const MIGRATION_ARRAY: &[M] =
    &[M::up(include_str!("../migrations/001_init.sql")).foreign_key_check()];

const MIGRATIONS: Migrations = Migrations::from_slice(MIGRATION_ARRAY);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleListItem {
    id: String,
    title: String,
    excerpt: String,
    site: String,
    url: String,
    created_at: String,
    reading_time: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    id: String,
    url: String,
    canonical_url: String,
    title: String,
    description: String,
    publisher: String,
    site: String,
    authors: Vec<String>,
    tags: Vec<String>,
    published_at: Option<String>,
    modified_at: Option<String>,
    content_html: String,
    word_count: i64,
    reading_time_seconds: i64,
    status: String,
    language: String,
    created_at: String,
    archived: bool,
    progress: Option<ReadingProgress>,
    has_metadata_edits: bool,
    highlight_count: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleMetadataInput {
    pub title: String,
    pub author: String,
    pub site_name: String,
    pub published_at: String,
}

#[derive(Serialize)]
pub struct SearchResult {
    #[serde(flatten)]
    article: ArticleListItem,
    archived: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingProgress {
    block_id: Option<String>,
    block_fraction: f64,
    fraction: f64,
}

pub struct Library {
    db: Connection,
}

const AUTHORS: &str = "(SELECT json_group_array(name) FROM (
    SELECT au.name FROM article_authors aa JOIN authors au ON au.id = aa.author_id
    WHERE aa.article_id = a.id ORDER BY aa.author_order, au.name
))";
const TAGS: &str = "(SELECT json_group_array(name) FROM (
    SELECT t.name FROM article_tags at JOIN tags t ON t.id = at.tag_id
    WHERE at.article_id = a.id ORDER BY t.name
))";
const LIST_COLUMNS: &str = "a.id, a.title, a.description, a.url, a.created_at,
    a.reading_time_seconds, a.content_html, a.content_text, a.edited_title,
    a.edited_site_name, p.name";

impl Library {
    pub fn open(path: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            std::fs::create_dir_all(parent)?;
        }
        let mut db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "foreign_keys", false)?;
        MIGRATIONS.to_latest(&mut db)?;
        db.pragma_update(None, "foreign_keys", true)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        Ok(Self { db })
    }

    pub fn list(&self, archived: bool) -> rusqlite::Result<Vec<ArticleListItem>> {
        let mut statement = self.db.prepare(&format!(
            "SELECT {LIST_COLUMNS}
             FROM articles a LEFT JOIN publishers p ON p.id = a.publisher_id
             WHERE (a.archived_at IS NOT NULL) = ?1
             ORDER BY COALESCE(a.archived_at, a.created_at) DESC, a.id DESC"
        ))?;
        let rows = statement.query_map([archived], list_item)?;
        rows.collect()
    }

    pub fn search(&self, query: &str) -> rusqlite::Result<Vec<SearchResult>> {
        let query = search_text(query);
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let mut statement = self.db.prepare(&format!(
            "SELECT {LIST_COLUMNS}, a.archived_at IS NOT NULL, a.edited_author, {AUTHORS}
             FROM articles a LEFT JOIN publishers p ON p.id = a.publisher_id
             ORDER BY a.created_at DESC, a.id DESC"
        ))?;
        let mut rows = statement.query([])?;
        let mut metadata_matches = Vec::new();
        let mut body_matches = Vec::new();
        while let Some(row) = rows.next()? {
            let url: String = row.get(3)?;
            let host = source_host(&url);
            let title = effective_title(
                &text(row, 1)?,
                row.get::<_, Option<String>>(8)?.as_deref(),
                &host,
            );
            let publisher = text(row, 10)?;
            let site = effective_site(
                row.get::<_, Option<String>>(9)?.as_deref(),
                &publisher,
                &host,
            );
            let author = effective_author(
                names(row, 13)?,
                row.get::<_, Option<String>>(12)?.as_deref(),
            );
            let matches_metadata = search_text(&title).contains(&query)
                || search_text(&site).contains(&query)
                || search_text(&author).contains(&query)
                || search_text(&host).contains(&query);
            let matches = if matches_metadata {
                &mut metadata_matches
            } else if search_text(row.get_ref(7)?.as_str()?).contains(&query) {
                &mut body_matches
            } else {
                continue;
            };
            matches.push(SearchResult {
                article: list_item(row)?,
                archived: row.get(11)?,
            });
        }
        metadata_matches.extend(body_matches);
        Ok(metadata_matches)
    }

    pub fn get(&self, id: &str) -> rusqlite::Result<Option<Article>> {
        self.db
            .query_row(
                &format!(
                    "SELECT a.id, a.url, a.canonical_url, a.title, a.description, p.name,
            {AUTHORS}, {TAGS}, a.published_at, a.modified_at, a.content_html, a.word_count,
            a.reading_time_seconds, a.status, a.language, a.created_at, a.archived_at IS NOT NULL,
            progress.article_id, progress.block_id, progress.block_fraction, progress.fraction,
            a.edited_title, a.edited_author, a.edited_site_name, a.edited_published_at,
            (SELECT COUNT(*) FROM article_highlights h WHERE h.article_id = a.id)
            FROM articles a
            LEFT JOIN article_progress progress ON progress.article_id = a.id
            LEFT JOIN publishers p ON p.id = a.publisher_id WHERE a.id = ?1"
                ),
                [id],
                |row| {
                    let url: String = row.get(1)?;
                    let host = source_host(&url);
                    let raw_title = text(row, 3)?;
                    let publisher = normalize(&text(row, 5)?);
                    let parsed_authors = names(row, 6)?
                        .into_iter()
                        .filter_map(author_name)
                        .collect::<Vec<_>>();
                    let edited_title: Option<String> = row.get(21)?;
                    let edited_author: Option<String> = row.get(22)?;
                    let edited_site: Option<String> = row.get(23)?;
                    let edited_date: Option<String> = row.get(24)?;
                    let title = effective_title(&raw_title, edited_title.as_deref(), &host);
                    let description = description_text(&text(row, 4)?, &title).unwrap_or_default();
                    let has_metadata_edits = edited_title.is_some()
                        || edited_author.is_some()
                        || edited_site.is_some()
                        || edited_date.is_some();
                    Ok(Article {
                        id: row.get(0)?,
                        url,
                        canonical_url: text(row, 2)?,
                        title,
                        description,
                        publisher: if usable(&publisher) {
                            publisher
                        } else {
                            String::new()
                        },
                        site: effective_site(edited_site.as_deref(), &text(row, 5)?, &host),
                        authors: effective_authors(parsed_authors, edited_author.as_deref()),
                        tags: names(row, 7)?,
                        published_at: effective_date(edited_date, row.get(8)?),
                        modified_at: row.get(9)?,
                        content_html: row.get(10)?,
                        word_count: row.get(11)?,
                        reading_time_seconds: row.get(12)?,
                        status: row.get(13)?,
                        language: text(row, 14)?,
                        created_at: row.get(15)?,
                        archived: row.get(16)?,
                        progress: if row.get::<_, Option<String>>(17)?.is_some() {
                            Some(ReadingProgress {
                                block_id: row.get(18)?,
                                block_fraction: row.get(19)?,
                                fraction: row.get(20)?,
                            })
                        } else {
                            None
                        },
                        has_metadata_edits,
                        highlight_count: row.get(25)?,
                    })
                },
            )
            .optional()
    }

    pub fn update_metadata(
        &mut self,
        id: &str,
        details: ArticleMetadataInput,
    ) -> Result<Article, String> {
        let title = normalize(&details.title);
        if title.is_empty() {
            return Err("Title is required".into());
        }
        let author = normalize(&details.author);
        let site_name = normalize(&details.site_name);
        let published_at = details.published_at.trim().to_owned();
        if !published_at.is_empty() && NaiveDate::parse_from_str(&published_at, "%Y-%m-%d").is_err()
        {
            return Err("Enter a valid published date".into());
        }

        let transaction = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql_error)?;
        let parsed = transaction
            .query_row(
                &format!(
                    "SELECT a.title, a.url, p.name, {AUTHORS}, a.published_at
                     FROM articles a LEFT JOIN publishers p ON p.id = a.publisher_id
                     WHERE a.id = ?1"
                ),
                [id],
                |row| {
                    Ok((
                        text(row, 0)?,
                        text(row, 1)?,
                        text(row, 2)?,
                        names(row, 3)?,
                        row.get::<_, Option<String>>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(sql_error)?;
        let Some((raw_title, url, publisher, authors, parsed_published_at)) = parsed else {
            return Err("Article was not found".into());
        };
        let host = source_host(&url);
        let parsed_title = display_title(&raw_title, &host);
        let parsed_author = authors
            .into_iter()
            .filter_map(author_name)
            .collect::<Vec<_>>()
            .join(", ");
        let parsed_site = parsed_site(&publisher, &host);
        let parsed_date = parsed_published_at
            .as_deref()
            .and_then(|value| value.get(..10))
            .unwrap_or_default()
            .to_owned();

        let edited_title = (title != parsed_title).then_some(title);
        let edited_author = (author != parsed_author).then_some(author);
        let edited_site_name = (site_name != parsed_site).then_some(site_name);
        let edited_published_at = (published_at != parsed_date).then_some(published_at);
        transaction
            .execute(
                "UPDATE articles
                 SET edited_title = ?2, edited_author = ?3, edited_site_name = ?4,
                     edited_published_at = ?5, updated_at = ?6
                 WHERE id = ?1",
                params![
                    id,
                    edited_title,
                    edited_author,
                    edited_site_name,
                    edited_published_at,
                    Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string()
                ],
            )
            .map_err(sql_error)?;
        transaction.commit().map_err(sql_error)?;
        self.get(id)
            .map_err(sql_error)?
            .ok_or_else(|| "Article was not found".into())
    }

    pub fn reset_metadata(&self, id: &str) -> Result<Article, String> {
        let changed = self
            .db
            .execute(
                "UPDATE articles
                 SET edited_title = NULL, edited_author = NULL, edited_site_name = NULL,
                     edited_published_at = NULL, updated_at = ?2
                 WHERE id = ?1",
                params![id, Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string()],
            )
            .map_err(sql_error)?;
        if changed == 0 {
            return Err("Article was not found".into());
        }
        self.get(id)
            .map_err(sql_error)?
            .ok_or_else(|| "Article was not found".into())
    }

    pub fn save_progress(
        &self,
        article_id: &str,
        progress: ReadingProgress,
    ) -> rusqlite::Result<()> {
        self.db.execute(
            "INSERT INTO article_progress (article_id, block_id, block_fraction, fraction)
             SELECT id, ?2, ?3, ?4 FROM articles WHERE id = ?1
             ON CONFLICT(article_id) DO UPDATE
             SET block_id = excluded.block_id, block_fraction = excluded.block_fraction, fraction = excluded.fraction",
            params![article_id, progress.block_id, progress.block_fraction, progress.fraction],
        )?;
        Ok(())
    }

    pub fn set_archived(&self, id: &str, archived: bool) -> Result<(), String> {
        let changed = self
            .db
            .execute(
                "UPDATE articles SET archived_at = CASE WHEN ?2 THEN COALESCE(archived_at, ?3) END
             WHERE id = ?1",
                params![
                    id,
                    archived,
                    Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string()
                ],
            )
            .map_err(sql_error)?;
        if changed == 0 {
            return Err("Article was not found".into());
        }
        Ok(())
    }

    pub fn delete(&self, id: &str) -> rusqlite::Result<()> {
        self.db
            .execute("DELETE FROM articles WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn contains(&self, url: &str) -> rusqlite::Result<bool> {
        exists(&self.db, url, url)
    }

    pub fn save(&mut self, url: &str, extracted: Extracted) -> Result<Article, String> {
        let metadata = extracted.metadata;
        let id = Uuid::new_v4().simple().to_string();
        let now = Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string();
        let words = extracted
            .text
            .split([' ', '\t', '\r', '\n'])
            .filter(|word| !word.is_empty())
            .count() as i64;
        let reading_seconds = (words * 60 + 224) / 225;
        let transaction = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql_error)?;
        if exists(&transaction, url, &metadata.canonical_url).map_err(sql_error)? {
            return Err("Article already saved".into());
        }
        let publisher = if metadata.publisher.trim().is_empty() {
            None
        } else {
            let normalized = normalize_name(&metadata.publisher);
            transaction
                .execute(
                    "INSERT INTO publishers (id, name, normalized_name, created_at, updated_at)
                VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(normalized_name) DO NOTHING",
                    params![
                        Uuid::new_v4().simple().to_string(),
                        metadata.publisher,
                        normalized,
                        now
                    ],
                )
                .map_err(sql_error)?;
            let publisher: String = transaction
                .query_row(
                    "SELECT id FROM publishers WHERE normalized_name = ?1",
                    [normalized],
                    |row| row.get(0),
                )
                .map_err(sql_error)?;
            Some(publisher)
        };
        transaction.execute("INSERT INTO articles (id, url, canonical_url, title, description, publisher_id,
            published_at, modified_at, content_html, content_text, word_count, reading_time_seconds, language,
            extraction_method, created_at, updated_at, fetched_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, ?15)",
            params![id, url, metadata.canonical_url, metadata.title, metadata.description, publisher,
                metadata.published_at, metadata.modified_at, extracted.html, extracted.text, words, reading_seconds,
                metadata.language, extracted.extraction_method, now]).map_err(sql_error)?;
        for (index, author) in metadata.authors.iter().enumerate() {
            let author_id = related_id(&transaction, Related::Author, author).map_err(sql_error)?;
            transaction.execute("INSERT INTO article_authors (article_id, author_id, author_order) VALUES (?1, ?2, ?3)
                ON CONFLICT(article_id, author_id) DO NOTHING", params![id, author_id, index as i64]).map_err(sql_error)?;
        }
        for tag in &metadata.tags {
            let tag_id = related_id(&transaction, Related::Tag, tag).map_err(sql_error)?;
            transaction
                .execute(
                    "INSERT INTO article_tags (article_id, tag_id) VALUES (?1, ?2)
                ON CONFLICT(article_id, tag_id) DO NOTHING",
                    params![id, tag_id],
                )
                .map_err(sql_error)?;
        }
        transaction.commit().map_err(sql_error)?;
        self.get(&id)
            .map_err(sql_error)?
            .ok_or_else(|| "Saved article could not be loaded".into())
    }
}

pub fn sql_error(error: rusqlite::Error) -> String {
    format!("Access library: {error}")
}

fn search_text(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn source_host(url: &str) -> String {
    url::Url::parse(url)
        .map(|url| hostname(&url))
        .unwrap_or_default()
}

fn display_title(stored: &str, site: &str) -> String {
    let title = normalize(stored);
    if usable(&title) {
        return title;
    }
    if site.is_empty() {
        "Untitled".into()
    } else {
        site.to_owned()
    }
}

fn first_paragraph(html: &str) -> Option<String> {
    let fragment = Html::parse_fragment(html);
    let selector = Selector::parse("p[data-text-block]").expect("valid static selector");
    fragment
        .select(&selector)
        .map(|element| normalize(&element.text().collect::<String>()))
        .find(|text| usable(text) && text.chars().any(char::is_alphabetic))
}

fn excerpt(value: &str) -> String {
    const LIMIT: usize = 200;
    let value = normalize(value);
    let Some((end, _)) = value.char_indices().nth(LIMIT - 1) else {
        return value;
    };
    if value.chars().count() <= LIMIT {
        return value;
    }
    let prefix = &value[..end];
    let boundary = value[end..]
        .starts_with(' ')
        .then_some(prefix)
        .or_else(|| prefix.rsplit_once(' ').map(|(part, _)| part))
        .unwrap_or(prefix);
    format!("{boundary}…")
}

fn effective_title(parsed: &str, edited: Option<&str>, host: &str) -> String {
    match edited.map(normalize).filter(|value| !value.is_empty()) {
        Some(edited) => edited,
        None => display_title(parsed, host),
    }
}

fn parsed_site(publisher: &str, host: &str) -> String {
    let publisher = normalize(publisher);
    if usable(&publisher) {
        publisher
    } else {
        host.to_owned()
    }
}

fn effective_site(edited: Option<&str>, publisher: &str, host: &str) -> String {
    match edited {
        Some(edited) => normalize(edited),
        None => parsed_site(publisher, host),
    }
}

fn effective_authors(parsed: Vec<String>, edited: Option<&str>) -> Vec<String> {
    match edited.map(normalize) {
        Some(edited) if edited.is_empty() => Vec::new(),
        Some(edited) => vec![edited],
        None => parsed,
    }
}

fn effective_author(parsed: Vec<String>, edited: Option<&str>) -> String {
    match edited {
        Some(edited) => normalize(edited),
        None => parsed.join(", "),
    }
}

fn effective_date(edited: Option<String>, parsed: Option<String>) -> Option<String> {
    edited.or(parsed).filter(|value| !value.is_empty())
}

fn list_item(row: &Row<'_>) -> rusqlite::Result<ArticleListItem> {
    let url: String = row.get(3)?;
    let host = source_host(&url);
    let title = effective_title(
        &text(row, 1)?,
        row.get::<_, Option<String>>(8)?.as_deref(),
        &host,
    );
    let site = effective_site(
        row.get::<_, Option<String>>(9)?.as_deref(),
        &text(row, 10)?,
        &host,
    );
    let description = description_text(&text(row, 2)?, &title);
    let excerpt = if let Some(description) = description {
        excerpt(&description)
    } else {
        let html: &str = row.get_ref(6)?.as_str()?;
        let body: &str = row.get_ref(7)?.as_str()?;
        let paragraph = first_paragraph(html).or_else(|| {
            body.split("\n\n")
                .find(|part| usable(part) && part.chars().any(char::is_alphabetic))
                .map(str::to_owned)
        });
        excerpt(paragraph.as_deref().unwrap_or_default())
    };
    let seconds: i64 = row.get(5)?;
    Ok(ArticleListItem {
        id: row.get(0)?,
        title,
        excerpt,
        site,
        url,
        created_at: row.get(4)?,
        reading_time: (seconds + 59) / 60,
    })
}

fn text(row: &Row<'_>, index: usize) -> rusqlite::Result<String> {
    Ok(row.get::<_, Option<String>>(index)?.unwrap_or_default())
}

fn names(row: &Row<'_>, index: usize) -> rusqlite::Result<Vec<String>> {
    let json: String = row.get(index)?;
    serde_json::from_str(&json).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            index,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

fn exists(db: &Connection, url: &str, canonical: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM articles WHERE url IN (?1, ?2) OR canonical_url IN (?1, ?2))",
        params![url, canonical],
        |row| row.get(0),
    )
}

fn normalize_name(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

enum Related {
    Author,
    Tag,
}

fn related_id(db: &Connection, kind: Related, name: &str) -> rusqlite::Result<String> {
    let table = match kind {
        Related::Author => "authors",
        Related::Tag => "tags",
    };
    let normalized = normalize_name(name);
    db.execute(
        &format!(
            "INSERT INTO {table} (id, name, normalized_name) VALUES (?1, ?2, ?3)
        ON CONFLICT(normalized_name) DO NOTHING"
        ),
        params![Uuid::new_v4().simple().to_string(), name, normalized],
    )?;
    db.query_row(
        &format!("SELECT id FROM {table} WHERE normalized_name = ?1"),
        [normalized],
        |row| row.get(0),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extract;
    use url::Url;

    #[test]
    fn persists_reading_progress_by_article() {
        let path = std::env::temp_dir().join(format!("slate-progress-{}.db", Uuid::new_v4()));
        {
            let library = Library::open(&path).unwrap();
            library
                .db
                .execute_batch(
                    "INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
                     VALUES ('a', 'https://example.test', 'Saved', '<p>Old</p>', 'Old', 'now', 'now', 'now');",
                )
                .unwrap();
        }
        {
            let library = Library::open(&path).unwrap();
            assert!(library.get("a").unwrap().unwrap().progress.is_none());
            library
                .save_progress(
                    "a",
                    ReadingProgress {
                        block_id: None,
                        block_fraction: 0.,
                        fraction: 0.25,
                    },
                )
                .unwrap();
            library
                .save_progress(
                    "a",
                    ReadingProgress {
                        block_id: Some("b4".into()),
                        block_fraction: 0.5,
                        fraction: 0.75,
                    },
                )
                .unwrap();
            library.set_archived("a", true).unwrap();
        }
        {
            let library = Library::open(&path).unwrap();
            let article = library.get("a").unwrap().unwrap();
            assert!(article.archived);
            assert_eq!(article.status, "unread");
            let progress = article.progress.unwrap();
            assert_eq!(progress.block_id.as_deref(), Some("b4"));
            assert_eq!((progress.block_fraction, progress.fraction), (0.5, 0.75));
            library.delete("a").unwrap();
            library.save_progress("a", progress).unwrap();
            let count: i64 = library
                .db
                .query_row("SELECT count(*) FROM article_progress", [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0);
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn derives_list_excerpts_without_changing_saved_content_or_reader_subtitles() {
        let mut library = Library::open(Path::new(":memory:")).unwrap();
        let url = Url::parse("https://www.notebook.test/notes/backups").unwrap();
        let source = include_str!("../tests/fixtures/sparse-blog.html");
        let saved = library
            .save(url.as_str(), extract::article(source, &url).unwrap())
            .unwrap();
        assert!(saved.description.is_empty());
        assert!(saved.content_html.contains("data-text-block"));
        let item = library.list(false).unwrap().remove(0);
        assert_eq!(item.site, "notebook.test");
        assert_eq!(
            item.excerpt,
            "Backups count when you have verified a restore."
        );
        library.set_archived(&saved.id, true).unwrap();
        assert_eq!(library.list(true).unwrap()[0].excerpt, item.excerpt);
        let result = library.search("verified a restore").unwrap().remove(0);
        assert_eq!(result.article.excerpt, item.excerpt);
        let reopened = library.get(&saved.id).unwrap().unwrap();
        assert_eq!(reopened.content_html, saved.content_html);
        assert!(reopened.description.is_empty());

        library.db.execute(
            "INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
             VALUES ('legacy', 'https://www.legacy.test/a', '', '<p>Saved</p>', 'A usable legacy passage.',
                     '2026-01-01', '2026-01-01', '2026-01-01')",
            [],
        ).unwrap();
        let legacy = library.list(false).unwrap().remove(0);
        assert_eq!(legacy.title, "legacy.test");
        assert_eq!(legacy.excerpt, "A usable legacy passage.");
        let full = "文".repeat(201);
        let clipped = excerpt(&full);
        assert_eq!(clipped.chars().count(), 200);
        assert!(clipped.ends_with('…'));
        assert_eq!(excerpt(&"文".repeat(200)).chars().last(), Some('文'));
    }

    #[test]
    fn searches_saved_titles_sites_and_bodies_including_archive() {
        let library = Library::open(Path::new(":memory:")).unwrap();
        library.db.execute_batch(
            "INSERT INTO publishers (id, name, normalized_name, created_at, updated_at)
             VALUES ('site', 'Café Journal', 'café journal', '2026-01-01', '2026-01-01');
             INSERT INTO articles (id, title, url, publisher_id, content_html, content_text,
                                   created_at, updated_at, fetched_at, archived_at)
             VALUES ('title', 'Café 100%', 'https://example.org/a', NULL, '', 'body',
                     '2026-01-01', '2026-01-01', '2026-01-01', NULL),
                    ('site', 'Article', 'https://example.org/b', 'site', '', 'body',
                     '2026-01-02', '2026-01-02', '2026-01-02', '2026-01-04'),
                    ('legacy', 'Older article', 'https://example.test/c', NULL, '<p>Saved</p>', 'A CAFÉ
100% phrase',
                     '2026-01-03', '2026-01-03', '2026-01-03', NULL);",
        ).unwrap();
        let results = library.search(" CAFÉ ").unwrap();
        assert_eq!(
            results
                .iter()
                .map(|item| item.article.id.as_str())
                .collect::<Vec<_>>(),
            ["site", "title", "legacy"]
        );
        assert!(results[0].archived);
        assert_eq!(library.search("café  100%").unwrap().len(), 2);
        assert_eq!(
            library.search("EXAMPLE.TEST").unwrap()[0].article.id,
            "legacy"
        );
        for term in ["%", "_", "   ", "org/b"] {
            let count = if term == "%" { 2 } else { 0 };
            assert_eq!(library.search(term).unwrap().len(), count);
        }
    }

    #[test]
    fn edits_metadata_without_changing_parsed_values_and_searches_edits() {
        let mut library = Library::open(Path::new(":memory:")).unwrap();
        let source = r#"<title>Original title</title>
            <meta name="author" content="Ada, Lin">
            <meta property="og:site_name" content="Journal">
            <script type="application/ld+json">{"@type":"Article","headline":"Original title","datePublished":"2026-01-01T10:00:00Z"}</script>
            <article><p>Enough readable text for the saved article body to be parsed by the test.</p></article>"#;
        let url = Url::parse("https://example.test/article").unwrap();
        let saved = library
            .save(url.as_str(), extract::article(source, &url).unwrap())
            .unwrap();
        assert_eq!(saved.title, "Original title");
        assert_eq!(saved.authors, ["Ada", "Lin"]);
        assert_eq!(saved.site, "Journal");
        assert!(!saved.has_metadata_edits);

        let updated = library
            .update_metadata(
                &saved.id,
                ArticleMetadataInput {
                    title: "Corrected title".into(),
                    author: "Ada Lovelace".into(),
                    site_name: "Edited Site".into(),
                    published_at: "2026-02-03".into(),
                },
            )
            .unwrap();
        assert_eq!(updated.title, "Corrected title");
        assert_eq!(updated.authors, ["Ada Lovelace"]);
        assert_eq!(updated.site, "Edited Site");
        assert_eq!(updated.publisher, "Journal");
        assert_eq!(updated.published_at.as_deref(), Some("2026-02-03"));
        assert!(updated.has_metadata_edits);

        let item = library.list(false).unwrap().remove(0);
        assert_eq!(item.title, "Corrected title");
        assert_eq!(item.site, "Edited Site");
        for query in ["corrected", "ada lovelace", "edited site", "example.test"] {
            assert_eq!(library.search(query).unwrap()[0].article.id, saved.id);
        }
        for query in ["original title", "ada, lin", "journal"] {
            assert!(library.search(query).unwrap().is_empty());
        }
        assert_eq!(
            library.search("readable text").unwrap()[0].article.id,
            saved.id
        );

        let cleared = library
            .update_metadata(
                &saved.id,
                ArticleMetadataInput {
                    title: "Corrected title".into(),
                    author: String::new(),
                    site_name: String::new(),
                    published_at: String::new(),
                },
            )
            .unwrap();
        assert!(cleared.authors.is_empty());
        assert_eq!(cleared.site, "");
        assert_eq!(cleared.published_at, None);
        assert!(cleared.has_metadata_edits);

        let reset = library.reset_metadata(&saved.id).unwrap();
        assert_eq!(reset.title, "Original title");
        assert_eq!(reset.authors, ["Ada", "Lin"]);
        assert_eq!(reset.site, "Journal");
        assert!(reset
            .published_at
            .as_deref()
            .is_some_and(|value| value.starts_with("2026-01-01")));
        assert!(!reset.has_metadata_edits);

        let unchanged = library
            .update_metadata(
                &saved.id,
                ArticleMetadataInput {
                    title: reset.title.clone(),
                    author: reset.authors.join(", "),
                    site_name: reset.site.clone(),
                    published_at: "2026-01-01".into(),
                },
            )
            .unwrap();
        assert!(!unchanged.has_metadata_edits);
        assert_eq!(unchanged.published_at, reset.published_at);

        assert_eq!(
            library
                .update_metadata(
                    &saved.id,
                    ArticleMetadataInput {
                        title: "  ".into(),
                        author: String::new(),
                        site_name: String::new(),
                        published_at: String::new(),
                    },
                )
                .unwrap_err(),
            "Title is required"
        );
        assert_eq!(
            library
                .update_metadata(
                    &saved.id,
                    ArticleMetadataInput {
                        title: "Valid".into(),
                        author: String::new(),
                        site_name: String::new(),
                        published_at: "2026-13-40".into(),
                    },
                )
                .unwrap_err(),
            "Enter a valid published date"
        );
        assert_eq!(
            library.reset_metadata("missing").unwrap_err(),
            "Article was not found"
        );
    }

    #[test]
    fn saves_html_and_deduplicates_canonical_urls() {
        let mut library = Library::open(Path::new(":memory:")).unwrap();
        let source = r#"<title>Library test</title><meta name="author" content="Ada, Lin">
            <meta property="og:site_name" content="Slate"><meta name="keywords" content="systems, tests">
            <link rel="canonical" href="/canonical"><article><p>A library stores sufficient text to render an article
            after the website goes offline. This fixture also checks that saving another URL for the same article
            leaves the original row and its related metadata intact.</p></article>"#;
        let url = Url::parse("https://example.test/article").unwrap();
        let extract = || extract::article(source, &url).unwrap();
        let saved = library.save(url.as_str(), extract()).unwrap();
        assert!(saved.content_html.contains("data-text-block=\"b1\""));
        assert_eq!(saved.authors, ["Ada", "Lin"]);
        assert_eq!(saved.tags, ["systems", "tests"]);
        assert_eq!(saved.publisher, "Slate");
        assert!(library.contains("https://example.test/canonical").unwrap());
        assert!(
            matches!(library.save("https://example.test/other", extract()), Err(error) if error == "Article already saved")
        );
        let items = library.list(false).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].url, url.as_str());
        assert_eq!(items[0].created_at, saved.created_at);
        assert_eq!(items[0].reading_time, 1);
        assert_eq!(
            library.get(&saved.id).unwrap().unwrap().content_html,
            saved.content_html
        );
        library.set_archived(&saved.id, true).unwrap();
        assert!(library.contains(url.as_str()).unwrap());
        library.delete(&saved.id).unwrap();
        assert!(!library.contains(url.as_str()).unwrap());
        let resaved = library.save(url.as_str(), extract()).unwrap();
        assert_ne!(resaved.id, saved.id);
        assert!(!resaved.archived);
    }

    #[test]
    fn highlights_saved_html_across_blocks() {
        let mut library = Library::open(Path::new(":memory:")).unwrap();
        let body = "<article><ul><li><p>First paragraph in the entry.</p><p>Second paragraph in the same entry.</p></li></ul></article>";
        let url = Url::parse("https://example.test/post").unwrap();
        let fresh = extract::article(body, &url).unwrap();
        library.db.execute(
            "INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
             VALUES ('old', ?1, 'Saved', ?2, ?3, 'now', 'now', 'now')",
            params![url.as_str(), fresh.html, fresh.text],
        ).unwrap();

        let saved = library.get("old").unwrap().unwrap();
        assert_eq!(saved.content_html, fresh.html);
        assert_eq!(saved.highlight_count, 0);
        let fragment = Html::parse_fragment(&fresh.html);
        let stream = fragment
            .tree
            .root()
            .descendants()
            .filter_map(|node| match node.value() {
                scraper::Node::Text(text) => Some(text.to_string()),
                _ => None,
            })
            .collect::<String>();
        let exact = "entry.Second";
        let start = stream.find(exact).unwrap() as u32;
        library
            .create_highlight("old", start, start + exact.len() as u32, exact)
            .unwrap();
        let highlights = library.highlights("old").unwrap();
        assert_eq!(highlights.len(), 1);
        assert_eq!(library.get("old").unwrap().unwrap().highlight_count, 1);
        assert_eq!(
            serde_json::to_value(&highlights[0]).unwrap()["resolved"],
            serde_json::json!(true)
        );
        assert_eq!(
            library.get("old").unwrap().unwrap().content_html,
            fresh.html
        );
    }

    #[test]
    fn reads_stored_html_without_rewriting_it() {
        let library = Library::open(Path::new(":memory:")).unwrap();
        library.db.execute_batch("INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
            VALUES ('legacy', 'https://example.test/legacy', 'Legacy', '<p>Saved copy</p>', 'Saved copy', '2026-01-01', '2026-01-01', '2026-01-01');").unwrap();
        let saved = library.get("legacy").unwrap().unwrap();
        assert_eq!(saved.content_html, "<p>Saved copy</p>");
        let count: i64 = library
            .db
            .query_row("SELECT COUNT(*) FROM articles", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn persists_archive_moves_and_cascades_article_deletion() {
        let path = std::env::temp_dir().join(format!("slate-archive-{}.db", Uuid::new_v4()));
        {
            let library = Library::open(&path).unwrap();
            library
                .db
                .execute_batch(
                    "INSERT INTO articles (id, url, title, content_html, content_text, status, created_at, updated_at, fetched_at)
                     VALUES ('first', 'https://example.test/first', 'First', '<p data-text-block=\"b1\">Saved</p>', 'Saved', 'finished', '2026-01-01', '2026-01-01', '2026-01-01'),
                            ('second', 'https://example.test/second', 'Second', '<p>Legacy</p>', 'Legacy', 'unread', '2026-01-02', '2026-01-02', '2026-01-02');
                     INSERT INTO article_highlights (id, article_id, start_offset, end_offset, exact, prefix, suffix, selected_text, created_at)
                     VALUES ('mark','first',0,5,'Saved','','','Saved','2026-01-01');
                     INSERT INTO authors VALUES ('author','Writer','writer');
                     INSERT INTO article_authors VALUES ('first','author',0), ('second','author',0);",
                )
                .unwrap();
        }
        let ids = |library: &Library, archived| -> Vec<String> {
            library
                .list(archived)
                .unwrap()
                .into_iter()
                .map(|item| item.id)
                .collect()
        };
        {
            let library = Library::open(&path).unwrap();
            assert_eq!(ids(&library, false), ["second", "first"]);
            assert!(ids(&library, true).is_empty());
            assert_eq!(
                library.get("second").unwrap().unwrap().content_html,
                "<p>Legacy</p>"
            );
            library.set_archived("second", true).unwrap();
            library
                .db
                .execute(
                    "UPDATE articles SET archived_at = '2000-01-01' WHERE id = 'second'",
                    [],
                )
                .unwrap();
            library.set_archived("first", true).unwrap();
            library.set_archived("second", true).unwrap();
            assert_eq!(ids(&library, true), ["first", "second"]);
            assert!(ids(&library, false).is_empty());
        }
        {
            let library = Library::open(&path).unwrap();
            assert_eq!(ids(&library, true), ["first", "second"]);
            let article = library.get("first").unwrap().unwrap();
            assert!(article.archived);
            assert_eq!(article.status, "finished");
            assert_eq!(article.content_html, "<p data-text-block=\"b1\">Saved</p>");
            assert_eq!(library.highlights("first").unwrap().len(), 1);
            library.set_archived("first", false).unwrap();
            library.set_archived("second", false).unwrap();
            assert_eq!(ids(&library, false), ["second", "first"]);
            assert_eq!(library.highlights("first").unwrap().len(), 1);
            library.delete("first").unwrap();
            library.delete("first").unwrap();
            assert!(library.get("first").unwrap().is_none());
            assert!(library.set_archived("first", true).is_err());
            let count: i64 = library
                .db
                .query_row("SELECT COUNT(*) FROM article_highlights", [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0);
            let count: i64 = library
                .db
                .query_row("SELECT COUNT(*) FROM article_authors", [], |row| row.get(0))
                .unwrap();
            assert_eq!(count, 1);
            assert_eq!(library.get("second").unwrap().unwrap().authors, ["Writer"]);
        }
        std::fs::remove_file(path).unwrap();
    }
}
