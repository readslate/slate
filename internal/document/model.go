// Package document defines the application-owned representation of article
// content. The document is a small, versioned tree of semantic blocks that is
// independent of source-site markup and is persisted as JSON.
package document

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"unicode/utf16"
)

// Version is the only document schema version this application understands.
// Documents with any other version are rejected rather than rendered.
const Version = 1

// Block type values.
const (
	BlockParagraph = "paragraph"
	BlockHeading   = "heading"
	BlockQuote     = "quote"
	BlockList      = "list"
	BlockListItem  = "list_item"
	BlockCode      = "code"
	BlockImage     = "image"
	BlockDivider   = "divider"
	BlockTable     = "table"
	BlockTableRow  = "table_row"
	BlockTableCell = "table_cell"
)

// Inline type values.
const (
	InlineText  = "text"
	InlineLink  = "link"
	InlineBreak = "break"
)

// Inline mark values.
const (
	MarkBold   = "bold"
	MarkItalic = "italic"
	MarkCode   = "code"
)

// Document is the persisted article content representation.
//
// Text-bearing blocks persist a canonical plain-text string alongside their
// inline content. Future highlights anchor to Document -> Block ID -> a
// zero-based, end-exclusive range of UTF-16 code units into that block's text.
// UTF-16 is the convention used by browser Selection APIs, so the frontend can
// store browser offsets without reinterpreting them. UTF16Length is the
// conversion helper for Go-side checks. Ranges are not persisted yet.
type Document struct {
	Version int     `json:"version"`
	Blocks  []Block `json:"blocks"`
}

// Block is one node in the document tree. Type determines which fields are
// meaningful; containers such as quote, list, and table carry children.
type Block struct {
	ID       string   `json:"id"`
	Type     string   `json:"type"`
	Level    int      `json:"level,omitempty"`
	Ordered  bool     `json:"ordered,omitempty"`
	Inlines  []Inline `json:"inlines,omitempty"`
	Text     string   `json:"text,omitempty"`
	Language string   `json:"language,omitempty"`
	Src      string   `json:"src,omitempty"`
	Alt      string   `json:"alt,omitempty"`
	Header   bool     `json:"header,omitempty"`
	ColSpan  int      `json:"colSpan,omitempty"`
	RowSpan  int      `json:"rowSpan,omitempty"`
	Children []Block  `json:"children,omitempty"`
}

// Inline is one run of inline content. Marks apply to text and link runs.
// A break contributes one newline to canonical block text.
type Inline struct {
	Type  string   `json:"type"`
	Text  string   `json:"text,omitempty"`
	Href  string   `json:"href,omitempty"`
	Marks []string `json:"marks,omitempty"`
}

// Validate checks invariants that the renderer and future highlighting rely
// on: a supported version, unique block IDs, known node types, safe URLs, and
// canonical text that matches the inline content exactly.
func (d *Document) Validate() error {
	if d == nil {
		return errors.New("document is nil")
	}
	if d.Version != Version {
		return fmt.Errorf("unsupported document version %d", d.Version)
	}

	seen := make(map[string]struct{})
	for i := range d.Blocks {
		if err := validateBlock(&d.Blocks[i], seen); err != nil {
			return err
		}
	}
	return nil
}

func validateBlock(b *Block, seen map[string]struct{}) error {
	if strings.TrimSpace(b.ID) == "" {
		return errors.New("block has an empty id")
	}
	if _, ok := seen[b.ID]; ok {
		return fmt.Errorf("duplicate block id %q", b.ID)
	}
	seen[b.ID] = struct{}{}

	switch b.Type {
	case BlockParagraph:
		return validateTextBlock(b, true)
	case BlockHeading:
		if b.Level < 1 || b.Level > 6 {
			return fmt.Errorf("block %s has invalid heading level %d", b.ID, b.Level)
		}
		return validateTextBlock(b, true)
	case BlockQuote:
		if len(b.Children) == 0 {
			return fmt.Errorf("quote block %s has no children", b.ID)
		}
		return validateChildren(b.Children, seen)
	case BlockList:
		if len(b.Children) == 0 {
			return fmt.Errorf("list block %s has no children", b.ID)
		}
		for i := range b.Children {
			if b.Children[i].Type != BlockListItem {
				return fmt.Errorf("list block %s has a non-list-item child", b.ID)
			}
		}
		return validateChildren(b.Children, seen)
	case BlockListItem:
		if err := validateTextBlock(b, false); err != nil {
			return err
		}
		if b.Text == "" && len(b.Children) == 0 {
			return fmt.Errorf("list item %s is empty", b.ID)
		}
		for i := range b.Children {
			if b.Children[i].Type != BlockList {
				return fmt.Errorf("list item %s has a non-list child", b.ID)
			}
		}
		return validateChildren(b.Children, seen)
	case BlockCode:
		if b.Text == "" {
			return fmt.Errorf("code block %s has no text", b.ID)
		}
		return nil
	case BlockImage:
		if b.Src == "" {
			return fmt.Errorf("image block %s has no src", b.ID)
		}
		if !validURL(b.Src, false) {
			return fmt.Errorf("image block %s has an unsafe src", b.ID)
		}
		return validateTextBlock(b, false)
	case BlockDivider:
		return nil
	case BlockTable:
		if len(b.Children) == 0 {
			return fmt.Errorf("table block %s has no rows", b.ID)
		}
		for i := range b.Children {
			if b.Children[i].Type != BlockTableRow {
				return fmt.Errorf("table block %s has a non-row child", b.ID)
			}
		}
		return validateChildren(b.Children, seen)
	case BlockTableRow:
		if len(b.Children) == 0 {
			return fmt.Errorf("table row %s has no cells", b.ID)
		}
		for i := range b.Children {
			if b.Children[i].Type != BlockTableCell {
				return fmt.Errorf("table row %s has a non-cell child", b.ID)
			}
		}
		return validateChildren(b.Children, seen)
	case BlockTableCell:
		if b.ColSpan < 1 || b.RowSpan < 1 {
			return fmt.Errorf("table cell %s has invalid spans", b.ID)
		}
		return validateTextBlock(b, false)
	default:
		return fmt.Errorf("block %s has unknown type %q", b.ID, b.Type)
	}
}

func validateChildren(children []Block, seen map[string]struct{}) error {
	for i := range children {
		if err := validateBlock(&children[i], seen); err != nil {
			return err
		}
	}
	return nil
}

func validateTextBlock(b *Block, requireText bool) error {
	if err := validateInlines(b.Inlines); err != nil {
		return fmt.Errorf("block %s: %w", b.ID, err)
	}
	if got := InlinesText(b.Inlines); got != b.Text {
		return fmt.Errorf("block %s text does not match its inline content", b.ID)
	}
	if requireText && strings.TrimSpace(b.Text) == "" {
		return fmt.Errorf("block %s has no text", b.ID)
	}
	return nil
}

func validateInlines(inlines []Inline) error {
	for i := range inlines {
		in := &inlines[i]
		if err := validateMarks(in.Marks); err != nil {
			return err
		}
		switch in.Type {
		case InlineText:
			if in.Text == "" {
				return errors.New("inline text is empty")
			}
			if in.Href != "" {
				return errors.New("text inline has an href")
			}
		case InlineLink:
			if in.Text == "" {
				return errors.New("link has no text")
			}
			if !validURL(in.Href, true) {
				return fmt.Errorf("link has an unsafe href %q", in.Href)
			}
		case InlineBreak:
			if in.Text != "" || in.Href != "" || len(in.Marks) > 0 {
				return errors.New("break inline carries other content")
			}
		default:
			return fmt.Errorf("unknown inline type %q", in.Type)
		}
	}
	return nil
}

func validateMarks(marks []string) error {
	seen := make(map[string]struct{}, len(marks))
	for _, mark := range marks {
		switch mark {
		case MarkBold, MarkItalic, MarkCode:
		default:
			return fmt.Errorf("unknown inline mark %q", mark)
		}
		if _, ok := seen[mark]; ok {
			return fmt.Errorf("duplicate inline mark %q", mark)
		}
		seen[mark] = struct{}{}
	}
	return nil
}

func validURL(raw string, allowMailto bool) bool {
	parsed, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch parsed.Scheme {
	case "http", "https":
		return parsed.Host != ""
	case "mailto":
		return allowMailto && parsed.Opaque != ""
	default:
		return false
	}
}

// InlinesText derives the canonical plain text of an inline sequence. Link
// text is included; hrefs and marks are not. Breaks contribute one newline.
func InlinesText(inlines []Inline) string {
	var sb strings.Builder
	for _, in := range inlines {
		switch in.Type {
		case InlineText, InlineLink:
			sb.WriteString(in.Text)
		case InlineBreak:
			sb.WriteString("\n")
		}
	}
	return sb.String()
}

// PlainText flattens the document into readable text for metrics and
// compatibility storage. Block boundaries are separated by blank lines.
func (d *Document) PlainText() string {
	if d == nil {
		return ""
	}
	var parts []string
	appendPlainText(&parts, d.Blocks)
	return strings.Join(parts, "\n\n")
}

func appendPlainText(parts *[]string, blocks []Block) {
	for i := range blocks {
		b := &blocks[i]
		switch b.Type {
		case BlockParagraph, BlockHeading, BlockCode, BlockImage, BlockListItem, BlockTableCell:
			if b.Text != "" {
				*parts = append(*parts, b.Text)
			}
		}
		if len(b.Children) > 0 {
			appendPlainText(parts, b.Children)
		}
	}
}

// UTF16Length reports the number of UTF-16 code units in s. This is the unit
// used by JavaScript strings and browser Selection offsets.
func UTF16Length(s string) int {
	return len(utf16.Encode([]rune(s)))
}

// Marshal validates and encodes a document for persistence.
func Marshal(d *Document) ([]byte, error) {
	if err := d.Validate(); err != nil {
		return nil, fmt.Errorf("validate document: %w", err)
	}
	data, err := json.Marshal(d)
	if err != nil {
		return nil, fmt.Errorf("encode document: %w", err)
	}
	return data, nil
}

// Unmarshal decodes and validates a persisted document. Invalid or
// unsupported documents are rejected so callers can fall back to legacy HTML
// instead of rendering an incompatible tree.
func Unmarshal(data []byte) (*Document, error) {
	var d Document
	if err := json.Unmarshal(data, &d); err != nil {
		return nil, fmt.Errorf("decode document: %w", err)
	}
	if err := d.Validate(); err != nil {
		return nil, fmt.Errorf("validate document: %w", err)
	}
	return &d, nil
}
