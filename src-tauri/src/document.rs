use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use url::Url;

#[derive(Debug, Deserialize, Serialize)]
pub struct Document {
    pub version: u8,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Block {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ordered: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inlines: Vec<Inline>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub language: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub src: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub alt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub col_span: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_span: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<Block>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct Inline {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub href: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<String>,
}

impl Block {
    pub fn new(kind: &str) -> Self {
        Self {
            kind: kind.into(),
            ..Self::default()
        }
    }

    pub(crate) fn with_readable_defaults(mut self) -> Vec<Self> {
        self.children = std::mem::take(&mut self.children)
            .into_iter()
            .flat_map(Self::with_readable_defaults)
            .collect();
        if valid_block_content(&self) {
            return vec![self];
        }

        fn collect(block: Block, paragraphs: &mut Vec<Block>) {
            let text = if block.text.trim().is_empty() {
                inline_text(&block.inlines)
            } else {
                block.text
            };
            if !text.trim().is_empty() {
                let mut paragraph = Block::new("paragraph");
                paragraph.set_inlines(vec![Inline {
                    kind: "text".into(),
                    text,
                    ..Inline::default()
                }]);
                paragraphs.push(paragraph);
            }
            for child in block.children {
                collect(child, paragraphs);
            }
        }

        let mut paragraphs = Vec::new();
        collect(self, &mut paragraphs);
        paragraphs
    }

    pub fn set_inlines(&mut self, inlines: Vec<Inline>) {
        self.text = inline_text(&inlines);
        self.inlines = inlines;
    }
}

impl Document {
    pub fn new(mut blocks: Vec<Block>) -> Self {
        fn assign(blocks: &mut [Block], index: &mut usize) {
            for block in blocks {
                *index += 1;
                block.id = format!("b{index}");
                assign(&mut block.children, index);
            }
        }
        assign(&mut blocks, &mut 0);
        Self { version: 1, blocks }
    }

    #[cfg(test)]
    pub fn plain_text(&self) -> String {
        fn collect<'a>(blocks: &'a [Block], out: &mut Vec<&'a str>) {
            for block in blocks {
                if !block.text.is_empty() {
                    out.push(&block.text);
                }
                collect(&block.children, out);
            }
        }
        let mut parts = Vec::new();
        collect(&self.blocks, &mut parts);
        parts.join("\n\n")
    }

    pub fn from_json(json: &str) -> Option<Self> {
        let document: Self = serde_json::from_str(json).ok()?;
        document.valid().then_some(document)
    }

    pub fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.version == 1 && self.blocks.iter().all(|block| valid_block(block, &mut ids))
    }
}

fn inline_text(inlines: &[Inline]) -> String {
    inlines
        .iter()
        .map(|inline| {
            if inline.kind == "break" {
                "\n"
            } else {
                &inline.text
            }
        })
        .collect()
}

pub fn safe_url(url: &Url, allow_mail: bool) -> bool {
    match url.scheme() {
        "http" | "https" => url.has_host(),
        "mailto" => allow_mail && !url.path().is_empty(),
        _ => false,
    }
}

fn valid_inlines(block: &Block) -> bool {
    block.text == inline_text(&block.inlines)
        && block.inlines.iter().all(|inline| {
            let mut marks = HashSet::new();
            inline.marks.iter().all(|mark| {
                matches!(mark.as_str(), "bold" | "italic" | "code") && marks.insert(mark)
            }) && match inline.kind.as_str() {
                "text" => !inline.text.is_empty() && inline.href.is_empty(),
                "link" => {
                    !inline.text.is_empty()
                        && Url::parse(&inline.href).is_ok_and(|url| safe_url(&url, true))
                }
                "break" => {
                    inline.text.is_empty() && inline.href.is_empty() && inline.marks.is_empty()
                }
                _ => false,
            }
        })
}

fn valid_block<'a>(block: &'a Block, ids: &mut HashSet<&'a str>) -> bool {
    if block.id.trim().is_empty() || !ids.insert(&block.id) {
        return false;
    }
    valid_block_content(block) && block.children.iter().all(|child| valid_block(child, ids))
}

fn valid_block_content(block: &Block) -> bool {
    let children_are =
        |kind| !block.children.is_empty() && block.children.iter().all(|child| child.kind == kind);
    match block.kind.as_str() {
        "paragraph" => !block.text.trim().is_empty() && valid_inlines(block),
        "heading" => {
            matches!(block.level, Some(1..=6))
                && !block.text.trim().is_empty()
                && valid_inlines(block)
        }
        "quote" => !block.children.is_empty(),
        "list" => children_are("list_item"),
        "list_item" => {
            (!block.text.is_empty() || !block.children.is_empty())
                && block.children.iter().all(|child| {
                    matches!(
                        child.kind.as_str(),
                        "paragraph"
                            | "heading"
                            | "quote"
                            | "list"
                            | "code"
                            | "image"
                            | "divider"
                            | "table"
                    )
                })
                && valid_inlines(block)
        }
        "code" => !block.text.is_empty(),
        "image" => {
            Url::parse(&block.src).is_ok_and(|url| safe_url(&url, false)) && valid_inlines(block)
        }
        "divider" => true,
        "table" => children_are("table_row"),
        "table_row" => children_are("table_cell"),
        "table_cell" => {
            block.col_span.unwrap_or(0) > 0
                && block.row_span.unwrap_or(0) > 0
                && valid_inlines(block)
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_preserve_readable_text_and_supported_blocks() {
        let mut linked = Block::new("paragraph");
        linked.set_inlines(vec![Inline {
            kind: "link".into(),
            text: "Reference".into(),
            href: "https://example.test/".into(),
            ..Inline::default()
        }]);
        let mut code = Block::new("code");
        code.text = "let count = 2;".into();
        let mut quote = Block::new("quote");
        let mut unknown = Block::new("unsupported");
        unknown.text = "Readable replacement".into();
        quote.children = vec![unknown, Block::new("heading")];
        let blocks = vec![linked, quote, code]
            .into_iter()
            .flat_map(Block::with_readable_defaults)
            .collect();
        let doc = Document::new(blocks);
        assert!(doc.valid());
        assert_eq!(
            doc.plain_text(),
            "Reference\n\nReadable replacement\n\nlet count = 2;"
        );
        assert_eq!(doc.blocks[0].inlines[0].kind, "link");
        assert_eq!(doc.blocks[1].children[0].kind, "paragraph");
        assert_eq!(doc.blocks[2].kind, "code");
    }
}
