pub mod highlights;
use crate::{
    document::{Block, Document},
    extract::{
        metadata::{author_name, description_text, hostname, normalize, usable},
        Extracted,
    },
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use uuid::Uuid;

const SCHEMA: &str = include_str!("../schema.sql");
const SCHEMA_VERSION: i64 = 3;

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

#[derive(Serialize)]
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
    document: Option<Document>,
    word_count: i64,
    reading_time_seconds: i64,
    status: String,
    language: String,
    created_at: String,
    archived: bool,
    progress: Option<ReadingProgress>,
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

    pub fn list(&self, archived: bool) -> rusqlite::Result<Vec<ArticleListItem>> {
        let mut statement = self.db.prepare(
            "SELECT id, title, description, url, created_at, reading_time_seconds, document_json, content_text
             FROM articles WHERE (archived_at IS NOT NULL) = ?1
             ORDER BY COALESCE(archived_at, created_at) DESC, id DESC",
        )?;
        let rows = statement.query_map([archived], |row| list_item(row, 6, 7))?;
        rows.collect()
    }

    pub fn search(&self, query: &str) -> rusqlite::Result<Vec<SearchResult>> {
        let query = search_text(query);
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let mut statement = self.db.prepare(
            "SELECT a.id, a.title, a.description, a.url, a.created_at, a.reading_time_seconds,
                    a.archived_at IS NOT NULL, p.name, a.content_text, a.document_json
             FROM articles a LEFT JOIN publishers p ON p.id = a.publisher_id
             ORDER BY a.created_at DESC, a.id DESC",
        )?;
        let mut rows = statement.query([])?;
        let mut metadata_matches = Vec::new();
        let mut body_matches = Vec::new();
        while let Some(row) = rows.next()? {
            let title: &str = row.get_ref(1)?.as_str()?;
            let url: &str = row.get_ref(3)?.as_str()?;
            let publisher: Option<String> = row.get(7)?;
            let matches_metadata = search_text(title).contains(&query)
                || publisher.is_some_and(|name| search_text(&name).contains(&query))
                || url::Url::parse(url).ok().is_some_and(|url| {
                    url.host_str()
                        .is_some_and(|host| search_text(host).contains(&query))
                });
            let matches = if matches_metadata {
                &mut metadata_matches
            } else if search_text(row.get_ref(8)?.as_str()?).contains(&query) {
                &mut body_matches
            } else {
                continue;
            };
            matches.push(SearchResult {
                article: list_item(row, 9, 8)?,
                archived: row.get(6)?,
            });
        }
        metadata_matches.extend(body_matches);
        Ok(metadata_matches)
    }

    pub fn get(&self, id: &str) -> rusqlite::Result<Option<Article>> {
        let result = self.db.query_row(&format!("SELECT a.id, a.url, a.canonical_url, a.title, a.description, p.name,
            {AUTHORS}, {TAGS}, a.published_at, a.modified_at, a.content_html, a.document_json, a.word_count,
            a.reading_time_seconds, a.status, a.language, a.created_at, a.archived_at IS NOT NULL,
            progress.article_id, progress.block_id, progress.block_fraction, progress.fraction FROM articles a
            LEFT JOIN article_progress progress ON progress.article_id = a.id
            LEFT JOIN publishers p ON p.id = a.publisher_id WHERE a.id = ?1"), [id], |row| {
            let url: String = row.get(1)?;
            let site = source_host(&url);
            let stored = row.get::<_, Option<String>>(11)?;
            let document = stored.as_deref().and_then(Document::from_json);
            let title = display_title(&text(row, 3)?, document.as_ref(), &site);
            let description = description_text(&text(row, 4)?, &title).unwrap_or_default();
            let publisher = normalize(&text(row, 5)?);
            Ok((Article {
                id: row.get(0)?, url, canonical_url: text(row, 2)?, title,
                description, publisher: if usable(&publisher) { publisher } else { String::new() }, site,
                authors: names(row, 6)?.into_iter().filter_map(author_name).collect(), tags: names(row, 7)?,
                published_at: row.get(8)?, modified_at: row.get(9)?, content_html: row.get(10)?,
                document,
                word_count: row.get(12)?, reading_time_seconds: row.get(13)?, status: row.get(14)?,
                language: text(row, 15)?, created_at: row.get(16)?, archived: row.get(17)?,
                progress: if row.get::<_, Option<String>>(18)?.is_some() {
                    Some(ReadingProgress { block_id: row.get(19)?, block_fraction: row.get(20)?, fraction: row.get(21)? })
                } else { None },
            }, stored.is_none()))
        }).optional()?;
        let Some((mut article, missing_document)) = result else {
            return Ok(None);
        };
        if missing_document {
            if let Ok(base) =
                url::Url::parse(&article.canonical_url).or_else(|_| url::Url::parse(&article.url))
            {
                if let Some(document) =
                    crate::extract::recover_document(&article.content_html, &base, &article.title)
                {
                    let json = serde_json::to_string(&document).map_err(|error| {
                        rusqlite::Error::ToSqlConversionFailure(Box::new(error))
                    })?;
                    self.db.execute(
                        "UPDATE articles SET document_json = ?2 WHERE id = ?1 AND document_json IS NULL",
                        params![id, json],
                    )?;
                    article.document = Some(document);
                }
            }
        }
        Ok(Some(article))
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
    for column in ["document_json", "archived_at"] {
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('articles') WHERE name = ?1)",
            [column],
            |row| row.get(0),
        )?;
        if !exists {
            transaction.execute_batch(&format!("ALTER TABLE articles ADD COLUMN {column} TEXT"))?;
        }
    }
    transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    transaction.commit()?;
    Ok(())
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

fn display_title(stored: &str, document: Option<&Document>, site: &str) -> String {
    let title = normalize(stored);
    if usable(&title) {
        return title;
    }
    if let Some(heading) = document
        .and_then(|doc| doc.blocks.first())
        .filter(|block| block.kind == "heading" && usable(&block.text))
    {
        return normalize(&heading.text);
    }
    if site.is_empty() {
        "Untitled".into()
    } else {
        site.to_owned()
    }
}

fn first_paragraph(blocks: &[Block]) -> Option<&str> {
    for block in blocks {
        if block.kind == "paragraph"
            && block.text.chars().any(char::is_alphabetic)
            && usable(&block.text)
            && block.inlines.iter().any(|inline| {
                inline.kind == "text"
                    && !inline.marks.iter().any(|mark| mark == "code")
                    && inline.text.chars().any(char::is_alphabetic)
            })
        {
            return Some(&block.text);
        }
        if let Some(paragraph) = first_paragraph(&block.children) {
            return Some(paragraph);
        }
    }
    None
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

fn list_item(
    row: &Row<'_>,
    document_column: usize,
    text_column: usize,
) -> rusqlite::Result<ArticleListItem> {
    let url: String = row.get(3)?;
    let site = source_host(&url);
    let stored_title = normalize(&text(row, 1)?);
    let missing_title = !usable(&stored_title);
    let stored_description = text(row, 2)?;
    let mut title = display_title(&stored_title, None, &site);
    let mut description = description_text(&stored_description, &title);
    let document = if missing_title || description.is_none() {
        row.get::<_, Option<String>>(document_column)?
            .as_deref()
            .and_then(Document::from_json)
    } else {
        None
    };
    if missing_title {
        title = display_title(&stored_title, document.as_ref(), &site);
        description = description_text(&stored_description, &title);
    }
    let excerpt = if let Some(description) = description {
        excerpt(&description)
    } else if let Some(document) = &document {
        excerpt(first_paragraph(&document.blocks).unwrap_or_default())
    } else {
        let body: &str = row.get_ref(text_column)?.as_str()?;
        excerpt(
            body.split("\n\n")
                .find(|part| usable(part) && part.chars().any(char::is_alphabetic))
                .unwrap_or_default(),
        )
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
    fn migrates_and_persists_reading_progress_by_article() {
        let path = std::env::temp_dir().join(format!("slate-progress-{}.db", Uuid::new_v4()));
        {
            let db = Connection::open(&path).unwrap();
            db.execute_batch(
                SCHEMA
                    .split("CREATE TABLE IF NOT EXISTS article_progress")
                    .next()
                    .unwrap(),
            )
            .unwrap();
            db.pragma_update(None, "user_version", 2).unwrap();
            db.execute_batch("INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
                VALUES ('a', 'https://example.test', 'Saved', '<p>Old</p>', 'Old', 'now', 'now', 'now');").unwrap();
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
    fn derives_list_excerpts_without_changing_saved_documents_or_reader_subtitles() {
        let mut library = Library::open(Path::new(":memory:")).unwrap();
        let url = Url::parse("https://www.notebook.test/notes/backups").unwrap();
        let source = include_str!("../tests/fixtures/sparse-blog.html");
        let saved = library
            .save(url.as_str(), extract::article(source, &url).unwrap())
            .unwrap();
        let document = serde_json::to_string(&saved.document).unwrap();
        assert!(saved.description.is_empty());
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
        assert_eq!(serde_json::to_string(&reopened.document).unwrap(), document);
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
        let items = library.list(false).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].url, url.as_str());
        assert_eq!(items[0].created_at, saved.created_at);
        assert_eq!(items[0].reading_time, 1);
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
        library.set_archived(&saved.id, true).unwrap();
        assert!(library.contains(url.as_str()).unwrap());
        library.delete(&saved.id).unwrap();
        assert!(!library.contains(url.as_str()).unwrap());
        let resaved = library.save(url.as_str(), extract()).unwrap();
        assert_ne!(resaved.id, saved.id);
        assert!(!resaved.archived);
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
        assert!(saved.document.is_some());
    }

    #[test]
    fn restores_highlights_for_multi_paragraph_lists() {
        let library = Library::open(Path::new(":memory:")).unwrap();
        let body = "<article><ul><li><p>First paragraph in the entry.</p><p>Second paragraph in the same entry.</p></li></ul></article>";
        let url = Url::parse("https://example.test/post").unwrap();
        let fresh = extract::article(body, &url).unwrap();
        let original = serde_json::to_value(fresh.document.as_ref().unwrap()).unwrap();
        library.db.execute(
            "INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
             VALUES ('old', ?1, 'Saved', ?2, ?3, 'now', 'now', 'now')",
            params![url.as_str(), fresh.html, fresh.text],
        ).unwrap();

        let recovered = library.get("old").unwrap().unwrap();
        let document = recovered.document.unwrap();
        assert_eq!(serde_json::to_value(&document).unwrap(), original);
        let item = &document.blocks[0].children[0];
        assert_eq!(item.text, "First paragraph in the entry.");
        assert_eq!(item.children[0].text, "Second paragraph in the same entry.");
        let point = |block_id: &str| {
            serde_json::from_value(serde_json::json!({
                "blockId": block_id, "offset": 4,
            }))
            .unwrap()
        };
        let mut library = library;
        library
            .create_highlight("old", point(&item.id), point(&item.children[0].id))
            .unwrap();
        let reread = library.get("old").unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(reread.document).unwrap(),
            serde_json::to_value(document).unwrap()
        );
        assert_eq!(library.highlights("old").unwrap().len(), 1);
    }

    #[test]
    fn recovers_html_only_articles_but_keeps_unsupported_documents_in_fallback() {
        let library = Library::open(Path::new(":memory:")).unwrap();
        library.db.execute_batch("INSERT INTO articles (id, url, title, content_html, content_text, created_at, updated_at, fetched_at)
            VALUES ('legacy', 'https://example.test/legacy', 'Legacy', '<p>Saved copy</p>', 'Saved copy', '2026-01-01', '2026-01-01', '2026-01-01');").unwrap();
        let saved = library.get("legacy").unwrap().unwrap();
        assert_eq!(saved.content_html, "<p>Saved copy</p>");
        assert!(saved.document.is_some());
        library
            .db
            .execute(
                "UPDATE articles SET document_json = ?1 WHERE id = 'legacy'",
                [r#"{"version":2,"blocks":[]}"#],
            )
            .unwrap();
        assert!(library.get("legacy").unwrap().unwrap().document.is_none());
    }

    #[test]
    fn migrates_and_persists_archive_moves_and_cascades_article_deletion() {
        let path = std::env::temp_dir().join(format!("slate-archive-{}.db", Uuid::new_v4()));
        {
            let db = Connection::open(&path).unwrap();
            db.execute_batch(&SCHEMA.replace(",\n  archived_at TEXT", ""))
                .unwrap();
            db.pragma_update(None, "user_version", 1).unwrap();
            db.execute_batch(
                "INSERT INTO articles (id, url, title, content_html, content_text, status, created_at, updated_at, fetched_at, document_json)
                 VALUES ('first', 'https://example.test/first', 'First', '<p>Saved</p>', 'Saved', 'finished', '2026-01-01', '2026-01-01', '2026-01-01',
                         '{\"version\":1,\"blocks\":[{\"id\":\"b1\",\"type\":\"paragraph\",\"text\":\"Saved\",\"inlines\":[{\"type\":\"text\",\"text\":\"Saved\"}]}]}'),
                        ('second', 'https://example.test/second', 'Second', '<p>Legacy</p>', 'Legacy', 'unread', '2026-01-02', '2026-01-02', '2026-01-02', NULL);
                 INSERT INTO article_highlights VALUES ('mark','first','b1',0,'b1',5,'Saved','2026-01-01');
                 INSERT INTO authors VALUES ('author','Writer','writer');
                 INSERT INTO article_authors VALUES ('first','author',0), ('second','author',0);"
            ).unwrap();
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
            assert_eq!(article.document.unwrap().plain_text(), "Saved");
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
