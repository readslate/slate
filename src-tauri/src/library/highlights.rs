use super::{sql_error, Library};
use crate::document::{Block, Document};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    block_id: String,
    offset: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    block_id: String,
    start: usize,
    end: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Highlight {
    id: String,
    start: Endpoint,
    end: Endpoint,
    selected_text: String,
    spans: Vec<Span>,
}

fn document(db: &Connection, article_id: &str) -> Result<Document, String> {
    let json: Option<String> = db
        .query_row(
            "SELECT document_json FROM articles WHERE id = ?1",
            [article_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(sql_error)?
        .ok_or("Article not found")?;
    json.as_deref()
        .and_then(Document::from_json)
        .ok_or_else(|| "Highlights require a structured article.".into())
}

fn text_blocks(document: &Document) -> Vec<&Block> {
    fn collect<'a>(blocks: &'a [Block], out: &mut Vec<&'a Block>) {
        for block in blocks {
            if !block.text.is_empty()
                && matches!(
                    block.kind.as_str(),
                    "paragraph" | "heading" | "list_item" | "code" | "image" | "table_cell"
                )
            {
                out.push(block);
            }
            collect(&block.children, out);
        }
    }
    let mut blocks = Vec::new();
    collect(&document.blocks, &mut blocks);
    blocks
}

fn position(blocks: &[&Block], point: &Endpoint) -> Option<(usize, usize)> {
    Some((
        blocks.iter().position(|b| b.id == point.block_id)?,
        point.offset as usize,
    ))
}

// Only UTF-16 offsets at Unicode scalar boundaries have a UTF-8 byte index.
fn byte_index(text: &str, offset: usize) -> Option<usize> {
    let mut units = 0;
    for (byte, ch) in text.char_indices() {
        if units == offset {
            return Some(byte);
        }
        units += ch.len_utf16();
    }
    (units == offset).then_some(text.len())
}

fn resolve(blocks: &[&Block], start: &Endpoint, end: &Endpoint) -> Option<(String, Vec<Span>)> {
    let (first, from) = position(blocks, start)?;
    let (last, to) = position(blocks, end)?;
    let mut parts = Vec::new();
    let mut spans = Vec::new();
    for (n, block) in blocks.get(first..=last)?.iter().enumerate() {
        let begin = if n == 0 { from } else { 0 };
        let finish = if first + n == last {
            to
        } else {
            block.text.encode_utf16().count()
        };
        if begin >= finish {
            return None;
        }
        parts.push(&block.text[byte_index(&block.text, begin)?..byte_index(&block.text, finish)?]);
        spans.push(Span {
            block_id: block.id.clone(),
            start: begin,
            end: finish,
        });
    }
    let quote = parts.join("\n\n");
    (!quote.trim().is_empty()).then_some((quote, spans))
}

fn stored(db: &Connection, article_id: &str) -> Result<Vec<Highlight>, String> {
    let mut statement = db.prepare("SELECT id, start_block_id, start_offset_utf16, end_block_id, end_offset_utf16, selected_text
        FROM article_highlights WHERE article_id=?1 ORDER BY created_at, id").map_err(sql_error)?;
    let rows = statement
        .query_map([article_id], |row| {
            Ok(Highlight {
                id: row.get(0)?,
                start: Endpoint {
                    block_id: row.get(1)?,
                    offset: row.get(2)?,
                },
                end: Endpoint {
                    block_id: row.get(3)?,
                    offset: row.get(4)?,
                },
                selected_text: row.get(5)?,
                spans: vec![],
            })
        })
        .map_err(sql_error)?;
    rows.collect::<Result<_, _>>().map_err(sql_error)
}

impl Library {
    pub fn highlights(&self, article_id: &str) -> Result<Vec<Highlight>, String> {
        let document = document(&self.db, article_id)?;
        let blocks = text_blocks(&document);
        let mut highlights = stored(&self.db, article_id)?;
        for h in &mut highlights {
            if let Some((quote, spans)) = resolve(&blocks, &h.start, &h.end) {
                if quote == h.selected_text {
                    h.spans = spans;
                }
            }
        }
        highlights.sort_by_key(|h| position(&blocks, &h.start).unwrap_or((usize::MAX, 0)));
        Ok(highlights)
    }

    pub fn create_highlight(
        &mut self,
        article_id: &str,
        start: Endpoint,
        end: Endpoint,
    ) -> Result<Highlight, String> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql_error)?;
        let document = document(&tx, article_id)?;
        let blocks = text_blocks(&document);
        let (selected_text, spans) = resolve(&blocks, &start, &end)
            .ok_or("Select a nonempty passage within the article.")?;
        let selection_start = position(&blocks, &start);
        let selection_end = position(&blocks, &end);
        for mut existing in stored(&tx, article_id)? {
            if existing.start == start
                && existing.end == end
                && existing.selected_text == selected_text
            {
                existing.spans = spans;
                return Ok(existing);
            }
            if let (Some(a), Some(b)) = (
                position(&blocks, &existing.start),
                position(&blocks, &existing.end),
            ) {
                if Some(a) < selection_end && selection_start < Some(b) {
                    return Err("This selection overlaps an existing highlight.".into());
                }
            }
        }
        let id = Uuid::new_v4().simple().to_string();
        tx.execute(
            "INSERT INTO article_highlights
             (id, article_id, start_block_id, start_offset_utf16, end_block_id, end_offset_utf16, selected_text, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, article_id, start.block_id, start.offset, end.block_id, end.offset, selected_text, Utc::now().to_rfc3339()],
        ).map_err(sql_error)?;
        tx.commit().map_err(sql_error)?;
        Ok(Highlight {
            id,
            start,
            end,
            selected_text,
            spans,
        })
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

    fn point(id: &str, offset: u32) -> Endpoint {
        Endpoint {
            block_id: id.into(),
            offset,
        }
    }

    fn seed(library: &Library) {
        let document = serde_json::json!({"version":1,"blocks":[
            {"id":"b2","type":"paragraph","text":"A😀é\nlink","inlines":[
                {"type":"text","text":"A😀é","marks":["bold"]},{"type":"break"},
                {"type":"link","text":"link","href":"https://example.org/"}]},
            {"id":"b3","type":"list","children":[{"id":"b4","type":"list_item","text":"repeat","inlines":[{"type":"text","text":"repeat"}]}]},
            {"id":"b10","type":"code","text":"  repeat\nnext"}
        ]}).to_string();
        library.db.execute("INSERT INTO articles (id,url,title,content_html,content_text,created_at,updated_at,fetched_at,document_json)
            VALUES ('a','https://example.test','Example','','','now','now','now',?1)", [document]).unwrap();
    }

    #[test]
    fn reopens_and_resolves_utf16_across_blocks_in_reading_order() {
        let path = std::env::temp_dir().join(format!("slate-{}.db", Uuid::new_v4()));
        let mut library = Library::open(&path).unwrap();
        seed(&library);
        let later = library
            .create_highlight("a", point("b10", 2), point("b10", 8))
            .unwrap();
        let early = library
            .create_highlight("a", point("b2", 1), point("b10", 2))
            .unwrap();
        assert_eq!(early.selected_text, "😀é\nlink\n\nrepeat\n\n  ");
        assert_eq!(early.spans.len(), 3);
        assert_eq!(
            library
                .create_highlight("a", point("b2", 1), point("b10", 2))
                .unwrap()
                .id,
            early.id
        );
        drop(library);
        let library = Library::open(&path).unwrap();
        let rows = library.highlights("a").unwrap();
        assert_eq!(rows[0].id, early.id);
        assert_eq!(rows[0].spans[1].block_id, "b4");
        assert_eq!(rows[1].id, later.id);
        library.delete_highlight("wrong", &early.id).unwrap();
        assert_eq!(library.highlights("a").unwrap().len(), 2);
        library
            .db
            .execute(
                "UPDATE article_highlights SET selected_text='old quote' WHERE id=?1",
                [&early.id],
            )
            .unwrap();
        let unresolved = library.highlights("a").unwrap().remove(0);
        assert_eq!(unresolved.selected_text, "old quote");
        assert!(unresolved.spans.is_empty());
        library.delete_highlight("a", &early.id).unwrap();
        assert_eq!(library.highlights("a").unwrap().len(), 1);
        drop(library);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_invalid_and_overlapping_ranges() {
        let mut library = Library::open(std::path::Path::new(":memory:")).unwrap();
        seed(&library);
        for (a, b) in [
            (point("b2", 2), point("b2", 3)),
            (point("b2", 0), point("b2", 50)),
            (point("b4", 0), point("b2", 3)),
            (point("missing", 0), point("b2", 3)),
            (point("b4", 0), point("b4", 0)),
            (point("b10", 0), point("b10", 2)),
        ] {
            assert!(library.create_highlight("a", a, b).is_err());
        }
        library
            .create_highlight("a", point("b4", 2), point("b4", 4))
            .unwrap();
        for (a, b) in [(1, 3), (3, 5), (0, 6), (2, 3)] {
            assert!(library
                .create_highlight("a", point("b4", a), point("b4", b))
                .unwrap_err()
                .contains("overlaps"));
        }
        library
            .create_highlight("a", point("b4", 4), point("b4", 6))
            .unwrap();
    }
}
