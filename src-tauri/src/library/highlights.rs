use super::{sql_error, Library};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use scraper::{Html, Node};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const CONTEXT_CHARS: usize = 32;

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Highlight {
    id: String,
    start_offset: u32,
    end_offset: u32,
    exact: String,
    prefix: String,
    suffix: String,
    selected_text: String,
    note: Option<String>,
    resolved: bool,
}

struct Anchor {
    start_offset: u32,
    end_offset: u32,
    exact: String,
    prefix: String,
    suffix: String,
}

type StoredHighlight = (String, Anchor, String, Option<String>);

fn text_stream(html: &str) -> String {
    let fragment = Html::parse_fragment(html);
    let mut out = String::new();
    for node in fragment.tree.root().descendants() {
        if let Node::Text(text) = node.value() {
            out.push_str(text);
        }
    }
    out
}

// Only UTF-16 offsets at Unicode scalar boundaries have a UTF-8 byte index.
fn byte_index(text: &str, offset: usize) -> Option<usize> {
    let mut units = 0;
    for (byte, ch) in text.char_indices() {
        if units == offset {
            return Some(byte);
        }
        units += ch.len_utf16();
        if units > offset {
            return None;
        }
    }
    (units == offset).then_some(text.len())
}

fn context_before(text: &str, byte: usize) -> String {
    let mut chars = text[..byte]
        .chars()
        .rev()
        .take(CONTEXT_CHARS)
        .collect::<Vec<_>>();
    chars.reverse();
    chars.into_iter().collect()
}

fn context_after(text: &str, byte: usize) -> String {
    text[byte..].chars().take(CONTEXT_CHARS).collect()
}

fn common_suffix_chars(left: &str, right: &str) -> usize {
    left.chars()
        .rev()
        .zip(right.chars().rev())
        .take_while(|(a, b)| a == b)
        .count()
}

fn common_prefix_chars(left: &str, right: &str) -> usize {
    left.chars()
        .zip(right.chars())
        .take_while(|(a, b)| a == b)
        .count()
}

fn exact_at(stream: &str, anchor: &Anchor) -> Option<(u32, u32)> {
    if anchor.exact.is_empty() || anchor.start_offset >= anchor.end_offset {
        return None;
    }
    let start = byte_index(stream, anchor.start_offset as usize)?;
    let end = byte_index(stream, anchor.end_offset as usize)?;
    (stream.get(start..end)? == anchor.exact).then_some((anchor.start_offset, anchor.end_offset))
}

type MatchScore = (usize, usize, std::cmp::Reverse<u32>, u32);

fn search_exact(stream: &str, anchor: &Anchor) -> Option<(u32, u32)> {
    if anchor.exact.is_empty() {
        return None;
    }
    let exact_units = anchor.exact.encode_utf16().count() as u32;
    let mut best: Option<(MatchScore, (u32, u32))> = None;
    let mut search_from = 0;
    while let Some(relative) = stream[search_from..].find(&anchor.exact) {
        let byte = search_from + relative;
        let start = stream[..byte].encode_utf16().count() as u32;
        let end = start + exact_units;
        let before = &stream[..byte];
        let after = &stream[byte + anchor.exact.len()..];
        let full = (!anchor.prefix.is_empty() && before.ends_with(&anchor.prefix)) as usize
            + (!anchor.suffix.is_empty() && after.starts_with(&anchor.suffix)) as usize;
        let partial = common_suffix_chars(before, &anchor.prefix)
            + common_prefix_chars(after, &anchor.suffix);
        let distance = std::cmp::Reverse(start.abs_diff(anchor.start_offset));
        let score = (full, partial, distance, start);
        if best.as_ref().is_none_or(|(current, _)| score > *current) {
            best = Some((score, (start, end)));
        }
        let advance = stream[byte..].chars().next().map_or(1, char::len_utf8);
        search_from = byte + advance;
    }
    best.map(|(_, range)| range)
}

fn resolve(stream: &str, anchor: &Anchor) -> Option<(u32, u32)> {
    exact_at(stream, anchor).or_else(|| search_exact(stream, anchor))
}

fn article_stream(db: &Connection, article_id: &str) -> Result<Option<String>, String> {
    let html: Option<String> = db
        .query_row(
            "SELECT content_html FROM articles WHERE id = ?1",
            [article_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(sql_error)?;
    Ok(html.map(|html| text_stream(&html)))
}

fn stored(db: &Connection, article_id: &str) -> Result<Vec<StoredHighlight>, String> {
    let mut statement = db
        .prepare(
            "SELECT id, start_offset, end_offset, exact, prefix, suffix, selected_text, note
             FROM article_highlights WHERE article_id = ?1 ORDER BY created_at, id",
        )
        .map_err(sql_error)?;
    let rows = statement
        .query_map([article_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                Anchor {
                    start_offset: row.get(1)?,
                    end_offset: row.get(2)?,
                    exact: row.get(3)?,
                    prefix: row.get(4)?,
                    suffix: row.get(5)?,
                },
                row.get::<_, String>(6)?,
                row.get(7)?,
            ))
        })
        .map_err(sql_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(sql_error)
}

impl Library {
    pub fn highlights(&self, article_id: &str) -> Result<Vec<Highlight>, String> {
        let stream = article_stream(&self.db, article_id)?.ok_or("Article not found")?;
        let rows = stored(&self.db, article_id)?;
        let mut highlights = rows
            .into_iter()
            .map(|(id, anchor, selected_text, note)| {
                let resolved = resolve(&stream, &anchor);
                let (start_offset, end_offset, resolved) = match resolved {
                    Some((start, end)) => (start, end, true),
                    None => (anchor.start_offset, anchor.end_offset, false),
                };
                Highlight {
                    id,
                    start_offset,
                    end_offset,
                    exact: anchor.exact,
                    prefix: anchor.prefix,
                    suffix: anchor.suffix,
                    selected_text,
                    note,
                    resolved,
                }
            })
            .collect::<Vec<_>>();
        highlights.sort_by_key(|highlight| {
            if highlight.resolved {
                (0, highlight.start_offset)
            } else {
                (1, 0)
            }
        });
        Ok(highlights)
    }

    pub fn create_highlight(
        &mut self,
        article_id: &str,
        start_offset: u32,
        end_offset: u32,
        exact: &str,
    ) -> Result<Highlight, String> {
        if exact.is_empty() || exact.trim().is_empty() {
            return Err("Select a nonempty passage within the article.".into());
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql_error)?;
        let stream = article_stream(&tx, article_id)?.ok_or("Article not found")?;
        let requested = Anchor {
            start_offset,
            end_offset,
            exact: exact.to_owned(),
            prefix: String::new(),
            suffix: String::new(),
        };
        let (resolved_start, resolved_end) =
            exact_at(&stream, &requested).ok_or("Select a nonempty passage within the article.")?;
        let start_byte = byte_index(&stream, resolved_start as usize)
            .ok_or("Select a nonempty passage within the article.")?;
        let end_byte = byte_index(&stream, resolved_end as usize)
            .ok_or("Select a nonempty passage within the article.")?;
        let prefix = context_before(&stream, start_byte);
        let suffix = context_after(&stream, end_byte);
        let anchor = Anchor {
            start_offset: resolved_start,
            end_offset: resolved_end,
            exact: exact.to_owned(),
            prefix,
            suffix,
        };
        let existing_rows = stored(&tx, article_id)?;
        for (id, existing, selected_text, note) in existing_rows {
            let existing_range = resolve(&stream, &existing);
            if let Some((existing_start, existing_end)) = existing_range {
                if existing_start == anchor.start_offset
                    && existing_end == anchor.end_offset
                    && existing.exact == anchor.exact
                {
                    return Ok(Highlight {
                        id,
                        start_offset: existing_start,
                        end_offset: existing_end,
                        exact: existing.exact,
                        prefix: existing.prefix,
                        suffix: existing.suffix,
                        selected_text,
                        note,
                        resolved: true,
                    });
                }
                if existing_start < anchor.end_offset && anchor.start_offset < existing_end {
                    return Err("This selection overlaps an existing highlight.".into());
                }
            }
        }
        let id = Uuid::new_v4().simple().to_string();
        tx.execute(
            "INSERT INTO article_highlights
             (id, article_id, start_offset, end_offset, exact, prefix, suffix, selected_text, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                article_id,
                anchor.start_offset,
                anchor.end_offset,
                anchor.exact,
                anchor.prefix,
                anchor.suffix,
                anchor.exact,
                Utc::now().to_rfc3339()
            ],
        )
        .map_err(sql_error)?;
        tx.commit().map_err(sql_error)?;
        Ok(Highlight {
            id,
            start_offset: anchor.start_offset,
            end_offset: anchor.end_offset,
            exact: anchor.exact,
            prefix: anchor.prefix,
            suffix: anchor.suffix,
            selected_text: exact.to_owned(),
            note: None,
            resolved: true,
        })
    }

    pub fn update_highlight_note(
        &self,
        article_id: &str,
        id: &str,
        note: Option<&str>,
    ) -> Result<Option<String>, String> {
        let note = note
            .map(str::trim)
            .filter(|note| !note.is_empty())
            .map(str::to_owned);
        let changed = self
            .db
            .execute(
                "UPDATE article_highlights SET note = ?1 WHERE article_id = ?2 AND id = ?3",
                params![note, article_id, id],
            )
            .map_err(sql_error)?;
        if changed == 0 {
            return Err("Highlight not found".into());
        }
        Ok(note)
    }

    pub fn delete_highlight(&self, article_id: &str, id: &str) -> Result<(), String> {
        self.db
            .execute(
                "DELETE FROM article_highlights WHERE article_id=?1 AND id=?2",
                params![article_id, id],
            )
            .map_err(sql_error)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(library: &Library) {
        let html = "<p data-text-block=\"b1\">A😀é<br>link</p><ul><li data-text-block=\"b2\">repeat</li></ul><pre data-text-block=\"b3\">  repeat\nnext</pre>";
        library
            .db
            .execute(
                "INSERT INTO articles (id,url,title,content_html,content_text,created_at,updated_at,fetched_at)
                 VALUES ('a','https://example.test','Example',?1,?2,'now','now','now')",
                params![html, text_stream(html)],
            )
            .unwrap();
    }

    fn offset(stream: &str, needle: &str) -> u32 {
        stream[..stream.find(needle).unwrap()]
            .encode_utf16()
            .count() as u32
    }

    #[test]
    fn reopens_and_resolves_utf16_offsets_and_context() {
        let path = std::env::temp_dir().join(format!("slate-{}.db", Uuid::new_v4()));
        let mut library = Library::open(&path).unwrap();
        seed(&library);
        let stream = text_stream(
            &library
                .db
                .query_row(
                    "SELECT content_html FROM articles WHERE id='a'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
        );
        let emoji_exact = "😀é";
        let emoji_start = offset(&stream, emoji_exact);
        let emoji_end = emoji_start + emoji_exact.encode_utf16().count() as u32;
        let early = library
            .create_highlight("a", emoji_start, emoji_end, emoji_exact)
            .unwrap();
        assert_eq!(early.selected_text, emoji_exact);
        assert_eq!(
            (early.start_offset, early.end_offset),
            (emoji_start, emoji_end)
        );
        assert_eq!(
            library
                .create_highlight("a", emoji_start, emoji_end, emoji_exact)
                .unwrap()
                .id,
            early.id
        );
        let repeat = "repeat";
        let repeat_start = offset(&stream, repeat);
        let repeat_end = repeat_start + repeat.encode_utf16().count() as u32;
        let region = library
            .create_highlight("a", repeat_start, repeat_end, repeat)
            .unwrap();
        drop(library);
        let library = Library::open(&path).unwrap();
        let rows = library.highlights("a").unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|row| row.resolved));
        assert_eq!(rows[0].id, early.id);
        assert_eq!(rows[1].id, region.id);
        library.delete_highlight("wrong", &early.id).unwrap();
        assert_eq!(library.highlights("a").unwrap().len(), 2);

        let shifted = format!("Intro <p>{}</p><p>Diversion</p>", {
            let mut html: String = library
                .db
                .query_row(
                    "SELECT content_html FROM articles WHERE id='a'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            html.insert_str(0, "prefix ");
            html
        });
        library
            .db
            .execute(
                "UPDATE articles SET content_html=?1 WHERE id='a'",
                [shifted],
            )
            .unwrap();
        let resolved = library.highlights("a").unwrap();
        let moved = resolved.iter().find(|row| row.id == early.id).unwrap();
        assert!(moved.resolved);
        assert!(moved.start_offset > emoji_start);
        assert_eq!(moved.selected_text, emoji_exact);

        library
            .db
            .execute(
                "UPDATE article_highlights SET exact='missing' WHERE id=?1",
                [&early.id],
            )
            .unwrap();
        let missing = library.highlights("a").unwrap();
        let unresolved = missing.iter().find(|row| row.id == early.id).unwrap();
        assert!(!unresolved.resolved);
        library.delete_highlight("a", &early.id).unwrap();
        assert_eq!(library.highlights("a").unwrap().len(), 1);
        drop(library);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn updates_and_clears_highlight_notes() {
        let mut library = Library::open(std::path::Path::new(":memory:")).unwrap();
        seed(&library);
        let stream = article_stream(&library.db, "a").unwrap().unwrap();
        let start = offset(&stream, "repeat");
        let end = start + "repeat".encode_utf16().count() as u32;
        let created = library.create_highlight("a", start, end, "repeat").unwrap();
        assert_eq!(created.note, None);

        let saved = library
            .update_highlight_note("a", &created.id, Some("  Check this\nagain  "))
            .unwrap();
        assert_eq!(saved.as_deref(), Some("Check this\nagain"));
        assert_eq!(library.highlights("a").unwrap()[0].note, saved);

        let duplicate = library.create_highlight("a", start, end, "repeat").unwrap();
        assert_eq!(duplicate.id, created.id);
        assert_eq!(duplicate.note, saved);

        assert!(library
            .update_highlight_note("wrong", &created.id, Some("Wrong article"))
            .is_err());
        assert!(library
            .update_highlight_note("a", "missing", Some("Missing highlight"))
            .is_err());
        assert_eq!(library.highlights("a").unwrap()[0].note, saved);

        assert_eq!(
            library
                .update_highlight_note("a", &created.id, Some("   "))
                .unwrap(),
            None
        );
        assert_eq!(library.highlights("a").unwrap()[0].note, None);
        library
            .update_highlight_note("a", &created.id, Some("Restored"))
            .unwrap();
        assert_eq!(
            library
                .update_highlight_note("a", &created.id, None)
                .unwrap(),
            None
        );
        assert_eq!(library.highlights("a").unwrap()[0].note, None);
    }

    #[test]
    fn rejects_invalid_and_overlapping_ranges() {
        let mut library = Library::open(std::path::Path::new(":memory:")).unwrap();
        seed(&library);
        let stream = text_stream("<p data-text-block=\"b1\">A😀é<br>link</p><ul><li data-text-block=\"b2\">repeat</li></ul><pre data-text-block=\"b3\">  repeat\nnext</pre>");
        for (start, end, exact) in [
            (0, 0, ""),
            (0, 50, "A😀élinkrepeat  repeat\nnext"),
            (1, 2, "😀"),
            (2, 3, "😀"),
            (18, 19, "repeat"),
            (0, 2, "A😀"),
            (0, 2, "   "),
        ] {
            assert!(library.create_highlight("a", start, end, exact).is_err());
        }
        let emoji_start = offset(&stream, "A");
        let emoji_end = offset(&stream, "link");
        let first = library
            .create_highlight("a", emoji_start, emoji_end, "A😀é")
            .unwrap();
        assert_eq!(first.start_offset, 0);
        let repeat_start = offset(&stream, "linkrepeat") + "link".encode_utf16().count() as u32;
        let repeat_end = repeat_start + "repeat".encode_utf16().count() as u32;
        for (start, end, exact) in [
            (0, 3, "A😀"),
            (emoji_start + 1, emoji_end, "😀é"),
            (emoji_start, emoji_end + 1, "A😀él"),
        ] {
            assert!(library
                .create_highlight("a", start, end, exact)
                .unwrap_err()
                .contains("overlaps"));
        }
        library
            .create_highlight("a", repeat_start, repeat_end, "repeat")
            .unwrap();
        library
            .create_highlight("a", repeat_end, repeat_end + 5, "  rep")
            .unwrap();
    }
}
