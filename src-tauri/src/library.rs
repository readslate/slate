use crate::{document::Document, extract::Extracted};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::Serialize;
use std::{path::Path, time::Duration};
use uuid::Uuid;

const SCHEMA: &str = include_str!("../schema.sql");
const SCHEMA_VERSION: i64 = 1;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleListItem {
    id: String,
    title: String,
    description: String,
    publisher: String,
    authors: Vec<String>,
    published_at: Option<String>,
    reading_time: i64,
    status: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    id: String,
    url: String,
    canonical_url: String,
    title: String,
    description: String,
    publisher: String,
    authors: Vec<String>,
    tags: Vec<String>,
    published_at: Option<String>,
    modified_at: Option<String>,
    content_html: String,
    document: Option<Document>,
    word_count: i64,
    reading_time_seconds: i64,
    status: String,
    language: String,
    created_at: String,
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
        db.pragma_update(None, "foreign_keys", true)?;
        migrate(&mut db)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        Ok(Self { db })
    }

    pub fn list(&self) -> rusqlite::Result<Vec<ArticleListItem>> {
        let mut statement = self.db.prepare(&format!(
            "SELECT a.id, a.title, a.description, p.name, {AUTHORS},
            a.published_at, a.reading_time_seconds, a.status FROM articles a
            LEFT JOIN publishers p ON p.id = a.publisher_id ORDER BY a.created_at DESC, a.id DESC"
        ))?;
        let rows = statement.query_map([], |row| {
            let seconds: i64 = row.get(6)?;
            Ok(ArticleListItem {
                id: row.get(0)?,
                title: row.get(1)?,
                description: text(row, 2)?,
                publisher: text(row, 3)?,
                authors: names(row, 4)?,
                published_at: row.get(5)?,
                reading_time: (seconds + 59) / 60,
                status: row.get(7)?,
            })
        })?;
        rows.collect()
    }

    pub fn get(&self, id: &str) -> rusqlite::Result<Option<Article>> {
        self.db.query_row(&format!("SELECT a.id, a.url, a.canonical_url, a.title, a.description, p.name,
            {AUTHORS}, {TAGS}, a.published_at, a.modified_at, a.content_html, a.document_json, a.word_count,
            a.reading_time_seconds, a.status, a.language, a.created_at FROM articles a
            LEFT JOIN publishers p ON p.id = a.publisher_id WHERE a.id = ?1"), [id], |row| {
            Ok(Article {
                id: row.get(0)?, url: row.get(1)?, canonical_url: text(row, 2)?, title: row.get(3)?,
                description: text(row, 4)?, publisher: text(row, 5)?, authors: names(row, 6)?, tags: names(row, 7)?,
                published_at: row.get(8)?, modified_at: row.get(9)?, content_html: row.get(10)?,
                document: row.get::<_, Option<String>>(11)?.as_deref().and_then(Document::from_json),
                word_count: row.get(12)?, reading_time_seconds: row.get(13)?, status: row.get(14)?,
                language: text(row, 15)?, created_at: row.get(16)?,
            })
        }).optional()
    }

    pub fn contains(&self, url: &str) -> rusqlite::Result<bool> {
        exists(&self.db, url, url)
    }

    pub fn save(&mut self, url: &str, extracted: Extracted) -> Result<Article, String> {
        let metadata = extracted.metadata;
        let document_json = extracted
            .document
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|err| format!("Encode article document: {err}"))?;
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
            extraction_method, created_at, updated_at, fetched_at, document_json)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'default', ?14, ?14, ?14, ?15)",
            params![id, url, metadata.canonical_url, metadata.title, metadata.description, publisher,
                metadata.published_at, metadata.modified_at, extracted.html, extracted.text, words, reading_seconds,
                metadata.language, now, document_json]).map_err(sql_error)?;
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

fn migrate(db: &mut Connection) -> Result<(), Box<dyn std::error::Error>> {
    let transaction = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(format!(
            "Library schema {version} is newer than supported version {SCHEMA_VERSION}"
        )
        .into());
    }
    transaction.execute_batch(SCHEMA)?;
    let column = transaction
        .query_row(
            "SELECT 1 FROM pragma_table_info('articles') WHERE name = 'document_json'",
            [],
            |_| Ok(()),
        )
        .optional()?;
    if column.is_none() {
        transaction.execute_batch("ALTER TABLE articles ADD COLUMN document_json TEXT")?;
    }
    transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    transaction.commit()?;
    Ok(())
}

pub fn sql_error(error: rusqlite::Error) -> String {
    format!("Access library: {error}")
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
    fn saves_documents_and_deduplicates_canonical_urls() {
        let mut library = Library::open(Path::new(":memory:")).unwrap();
        let source = r#"<title>Library test</title><meta name="author" content="Ada, Lin">
            <meta property="og:site_name" content="Slate"><meta name="keywords" content="systems, tests">
            <link rel="canonical" href="/canonical"><article><p>A library stores sufficient text to render an article
            after the website goes offline. This fixture also checks that saving another URL for the same article
            leaves the original row and its related metadata intact.</p></article>"#;
        let url = Url::parse("https://example.test/article").unwrap();
        let extract = || extract::article(source, &url).unwrap();
        let saved = library.save(url.as_str(), extract()).unwrap();
        assert!(saved.document.is_some());
        assert_eq!(saved.authors, ["Ada", "Lin"]);
        assert_eq!(saved.tags, ["systems", "tests"]);
        assert_eq!(saved.publisher, "Slate");
        assert!(library.contains("https://example.test/canonical").unwrap());
        assert!(
            matches!(library.save("https://example.test/other", extract()), Err(error) if error == "Article already saved")
        );
        assert_eq!(library.list().unwrap().len(), 1);
        assert_eq!(
            library
                .get(&saved.id)
                .unwrap()
                .unwrap()
                .document
                .unwrap()
                .blocks[0]
                .id,
            "b1"
        );
    }

    #[test]
    fn upgrades_the_legacy_schema_without_rewriting_articles() {
        let mut db = Connection::open_in_memory().unwrap();
        let old_schema = SCHEMA.replace(",\n  document_json TEXT", "");
        db.execute_batch(&old_schema).unwrap();
        db.execute_batch("INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
            VALUES ('legacy', 'https://example.test/legacy', 'Legacy', '<p>Saved copy</p>', 'Saved copy', '2026-01-01', '2026-01-01', '2026-01-01');").unwrap();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();
        let library = Library { db };
        let saved = library.get("legacy").unwrap().unwrap();
        assert_eq!(saved.content_html, "<p>Saved copy</p>");
        assert!(saved.document.is_none());
    }

    #[test]
    fn reads_legacy_and_unsupported_documents_through_html_fallback() {
        let library = Library::open(Path::new(":memory:")).unwrap();
        library.db.execute_batch("INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
            VALUES ('legacy', 'https://example.test/legacy', 'Legacy', '<p>Saved copy</p>', 'Saved copy', '2026-01-01', '2026-01-01', '2026-01-01');").unwrap();
        let saved = library.get("legacy").unwrap().unwrap();
        assert_eq!(saved.content_html, "<p>Saved copy</p>");
        assert!(saved.document.is_none());
        library
            .db
            .execute(
                "UPDATE articles SET document_json = ?1 WHERE id = 'legacy'",
                [r#"{"version":2,"blocks":[]}"#],
            )
            .unwrap();
        assert!(library.get("legacy").unwrap().unwrap().document.is_none());
    }
}
