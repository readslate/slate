package document

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"

	"github.com/PuerkitoBio/goquery"
	"golang.org/x/net/html"
)

// FromHTML converts normalized article HTML into a versioned document.
// The input is expected to have passed through the article normalizer, which
// removes source styling and resolves safe URLs. Unknown or unsupported
// structures degrade to readable paragraphs rather than dropping text.
func FromHTML(contentHTML, title string) (*Document, error) {
	parsed, err := goquery.NewDocumentFromReader(strings.NewReader(contentHTML))
	if err != nil {
		return nil, fmt.Errorf("parse content HTML: %w", err)
	}

	c := &converter{}
	blocks := c.flow(bodyNode(parsed), true)
	blocks = removeDuplicateTitle(blocks, title)

	doc := &Document{Version: Version, Blocks: blocks}
	counter := 0
	assignBlockIDs(doc.Blocks, &counter)

	if err := doc.Validate(); err != nil {
		return nil, fmt.Errorf("convert document: %w", err)
	}
	return doc, nil
}

func bodyNode(doc *goquery.Document) *html.Node {
	if body := doc.Find("body").First(); body.Length() > 0 {
		return body.Nodes[0]
	}
	if len(doc.Nodes) > 0 {
		return doc.Nodes[0]
	}
	return nil
}

type converter struct{}

// flow walks one container, accumulating inline runs and flushing them into
// paragraphs whenever a block boundary or image is reached.
func (c *converter) flow(parent *html.Node, allowImages bool) []Block {
	if parent == nil {
		return nil
	}

	var blocks []Block
	var inlineBuf []Inline
	flush := func() {
		blocks = append(blocks, blocksFromInlines(inlineBuf)...)
		inlineBuf = nil
	}

	for child := parent.FirstChild; child != nil; child = child.NextSibling {
		switch child.Type {
		case html.TextNode:
			appendTextInline(&inlineBuf, child.Data, nil)
		case html.ElementNode:
			tag := strings.ToLower(child.Data)
			switch {
			case tag == "br":
				appendBreak(&inlineBuf)
			case tag == "img":
				flush()
				if allowImages {
					if block, ok := imageBlock(child, nil, ""); ok {
						blocks = append(blocks, block)
					}
				}
			case blockElements[tag]:
				flush()
				blocks = append(blocks, c.convertBlock(child, allowImages)...)
			case hasImageDescendant(child):
				// An image nested inside an inline wrapper (typically a link)
				// cannot be represented inline, so convert the wrapper as flow.
				flush()
				blocks = append(blocks, c.flow(child, allowImages)...)
			default:
				c.collectInlineElement(child, nil, &inlineBuf)
			}
		}
	}
	flush()
	return blocks
}

var blockElements = map[string]bool{
	"p": true, "h1": true, "h2": true, "h3": true, "h4": true, "h5": true, "h6": true,
	"blockquote": true, "ul": true, "ol": true, "li": true,
	"pre": true, "figure": true, "figcaption": true, "hr": true,
	"table": true, "thead": true, "tbody": true, "tfoot": true,
	"tr": true, "td": true, "th": true,
	"div": true, "section": true, "article": true, "main": true,
	"header": true, "footer": true, "aside": true, "nav": true,
}

func (c *converter) convertBlock(n *html.Node, allowImages bool) []Block {
	tag := strings.ToLower(n.Data)
	switch tag {
	case "p", "div", "section", "article", "main", "header", "footer", "aside", "nav",
		"figcaption", "li", "tr", "td", "th", "thead", "tbody", "tfoot":
		return c.flow(n, allowImages)
	case "h1", "h2", "h3", "h4", "h5", "h6":
		inlines := trimInlineEdges(c.inlineContent(n))
		text := InlinesText(inlines)
		if strings.TrimSpace(text) == "" {
			return nil
		}
		level, _ := strconv.Atoi(tag[1:])
		return []Block{{Type: BlockHeading, Level: level, Inlines: inlines, Text: text}}
	case "blockquote":
		children := c.flow(n, allowImages)
		if len(children) == 0 {
			return nil
		}
		return []Block{{Type: BlockQuote, Children: children}}
	case "ul", "ol":
		return c.listBlock(n, tag == "ol", allowImages)
	case "pre":
		text := normalizedCodeText(n)
		if text == "" {
			return nil
		}
		return []Block{{Type: BlockCode, Text: text, Language: codeLanguage(n)}}
	case "figure":
		return c.figureBlocks(n, allowImages)
	case "hr":
		return []Block{{Type: BlockDivider}}
	case "table":
		if !isDataTable(n) {
			// Layout tables keep their text but must not become bordered grids.
			return c.flow(n, false)
		}
		return c.tableBlock(n)
	case "img":
		if !allowImages {
			return nil
		}
		if block, ok := imageBlock(n, nil, ""); ok {
			return []Block{block}
		}
		return nil
	default:
		return c.flow(n, allowImages)
	}
}

func (c *converter) listBlock(n *html.Node, ordered bool, allowImages bool) []Block {
	var items []Block
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if child.Type != html.ElementNode || !strings.EqualFold(child.Data, "li") {
			continue
		}
		if item, ok := c.listItem(child, allowImages); ok {
			items = append(items, item)
		}
	}
	if len(items) == 0 {
		return nil
	}
	return []Block{{Type: BlockList, Ordered: ordered, Children: items}}
}

func (c *converter) listItem(n *html.Node, allowImages bool) (Block, bool) {
	content := c.flow(n, allowImages)
	item := Block{Type: BlockListItem}
	if len(content) > 0 && content[0].Type == BlockParagraph {
		item.Inlines = content[0].Inlines
		item.Text = content[0].Text
		content = content[1:]
		if len(content) > 0 {
			item.Children = content
		}
	} else {
		item.Children = content
	}
	if item.Text == "" && len(item.Children) == 0 {
		return Block{}, false
	}
	return item, true
}

func (c *converter) figureBlocks(n *html.Node, allowImages bool) []Block {
	captionInlines, captionText := c.takeFigureCaption(n)
	blocks := c.flow(n, allowImages)
	if captionText == "" {
		return blocks
	}

	for i := range blocks {
		if blocks[i].Type == BlockImage {
			blocks[i].Inlines = captionInlines
			blocks[i].Text = captionText
			return blocks
		}
	}
	return append(blocks, Block{
		Type:    BlockParagraph,
		Inlines: captionInlines,
		Text:    captionText,
	})
}

// takeFigureCaption removes the first figcaption from the figure and returns
// its inline content. Removing it avoids emitting the caption twice.
func (c *converter) takeFigureCaption(n *html.Node) ([]Inline, string) {
	parent, caption := findFirstElement(n, "figcaption")
	if caption == nil || parent == nil {
		return nil, ""
	}
	inlines := trimInlineEdges(c.inlineContent(caption))
	text := InlinesText(inlines)
	parent.RemoveChild(caption)
	if strings.TrimSpace(text) == "" {
		return nil, ""
	}
	return inlines, text
}

func findFirstElement(n *html.Node, tag string) (*html.Node, *html.Node) {
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if child.Type != html.ElementNode {
			continue
		}
		if strings.EqualFold(child.Data, tag) {
			return n, child
		}
		if parent, found := findFirstElement(child, tag); found != nil {
			return parent, found
		}
	}
	return nil, nil
}

func (c *converter) tableBlock(table *html.Node) []Block {
	var rows []Block
	for _, row := range tableRows(table) {
		rowBlock := Block{Type: BlockTableRow}
		for cell := row.FirstChild; cell != nil; cell = cell.NextSibling {
			if cell.Type != html.ElementNode {
				continue
			}
			tag := strings.ToLower(cell.Data)
			if tag != "td" && tag != "th" {
				continue
			}
			inlines := trimInlineEdges(c.inlineContent(cell))
			rowBlock.Children = append(rowBlock.Children, Block{
				Type:    BlockTableCell,
				Header:  tag == "th",
				ColSpan: parseSpan(attr(cell, "colspan")),
				RowSpan: parseSpan(attr(cell, "rowspan")),
				Inlines: inlines,
				Text:    InlinesText(inlines),
			})
		}
		if len(rowBlock.Children) > 0 {
			rows = append(rows, rowBlock)
		}
	}
	if len(rows) == 0 {
		return c.flow(table, false)
	}
	return []Block{{Type: BlockTable, Children: rows}}
}

func tableRows(table *html.Node) []*html.Node {
	var rows []*html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			if child.Type != html.ElementNode {
				continue
			}
			switch strings.ToLower(child.Data) {
			case "table":
				// Do not treat a nested table's rows as this table's rows.
				continue
			case "tr":
				rows = append(rows, child)
			default:
				walk(child)
			}
		}
	}
	walk(table)
	return rows
}

func isDataTable(table *html.Node) bool {
	for _, row := range tableRows(table) {
		for cell := row.FirstChild; cell != nil; cell = cell.NextSibling {
			if cell.Type == html.ElementNode && strings.EqualFold(cell.Data, "th") {
				return true
			}
		}
	}
	return false
}

func parseSpan(raw string) int {
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || n < 1 {
		return 1
	}
	return n
}

func imageBlock(n *html.Node, caption []Inline, captionText string) (Block, bool) {
	src := attr(n, "src")
	if src == "" {
		return Block{}, false
	}
	return Block{
		Type:    BlockImage,
		Src:     src,
		Alt:     attr(n, "alt"),
		Inlines: caption,
		Text:    captionText,
	}, true
}

func (c *converter) inlineContent(n *html.Node) []Inline {
	var out []Inline
	c.collectInlineChildren(n, nil, &out)
	return out
}

func (c *converter) collectInlineChildren(n *html.Node, marks []string, out *[]Inline) {
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		switch child.Type {
		case html.TextNode:
			appendTextInline(out, child.Data, marks)
		case html.ElementNode:
			c.collectInlineElement(child, marks, out)
		}
	}
}

func (c *converter) collectInlineElement(n *html.Node, marks []string, out *[]Inline) {
	tag := strings.ToLower(n.Data)
	switch tag {
	case "br":
		appendBreak(out)
	case "img":
		// Inline images cannot be represented; block-level conversion handles
		// images that are direct children of a container.
		return
	case "a":
		href := attr(n, "href")
		if href == "" {
			c.collectInlineChildren(n, marks, out)
			return
		}
		var inner []Inline
		c.collectInlineChildren(n, marks, &inner)
		for _, in := range inner {
			switch in.Type {
			case InlineText:
				appendLinkInline(out, in.Text, href, in.Marks)
			case InlineLink:
				appendLinkInline(out, in.Text, in.Href, in.Marks)
			case InlineBreak:
				appendBreak(out)
			}
		}
	case "strong", "b":
		c.collectInlineChildren(n, addMark(marks, MarkBold), out)
	case "em", "i":
		c.collectInlineChildren(n, addMark(marks, MarkItalic), out)
	case "code":
		c.collectInlineChildren(n, addMark(marks, MarkCode), out)
	default:
		if blockElements[tag] {
			appendBreak(out)
			c.collectInlineChildren(n, marks, out)
			appendBreak(out)
			return
		}
		c.collectInlineChildren(n, marks, out)
	}
}

func appendTextInline(out *[]Inline, text string, marks []string) {
	text = collapseWhitespace(text)
	if text == "" {
		return
	}
	if n := len(*out); n > 0 {
		last := &(*out)[n-1]
		if last.Type == InlineText && sameMarks(last.Marks, marks) {
			last.Text += text
			return
		}
	}
	*out = append(*out, Inline{Type: InlineText, Text: text, Marks: marks})
}

func appendLinkInline(out *[]Inline, text, href string, marks []string) {
	text = collapseWhitespace(text)
	if text == "" {
		return
	}
	if n := len(*out); n > 0 {
		last := &(*out)[n-1]
		if last.Type == InlineLink && last.Href == href && sameMarks(last.Marks, marks) {
			last.Text += text
			return
		}
	}
	*out = append(*out, Inline{Type: InlineLink, Text: text, Href: href, Marks: marks})
}

func appendBreak(out *[]Inline) {
	*out = append(*out, Inline{Type: InlineBreak})
}

func addMark(marks []string, mark string) []string {
	for _, existing := range marks {
		if existing == mark {
			return marks
		}
	}
	next := make([]string, len(marks), len(marks)+1)
	copy(next, marks)
	return append(next, mark)
}

func sameMarks(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// blocksFromInlines turns an inline run into paragraphs. A single break is an
// inline newline; two or more consecutive breaks end the current paragraph.
func blocksFromInlines(inlines []Inline) []Block {
	var blocks []Block
	var current []Inline
	pendingBreaks := 0

	flush := func() {
		trimmed := trimInlineEdges(current)
		current = nil
		if len(trimmed) == 0 {
			return
		}
		text := InlinesText(trimmed)
		if strings.TrimSpace(text) == "" {
			return
		}
		blocks = append(blocks, Block{Type: BlockParagraph, Inlines: trimmed, Text: text})
	}

	for _, in := range inlines {
		if in.Type == InlineBreak {
			if len(current) > 0 {
				pendingBreaks++
			}
			continue
		}
		if pendingBreaks > 0 {
			if isWhitespaceOnlyInline(in) {
				continue
			}
			if pendingBreaks >= 2 {
				flush()
			} else if len(current) > 0 {
				current = append(current, Inline{Type: InlineBreak})
			}
			pendingBreaks = 0
		}
		current = append(current, in)
	}
	flush()
	return blocks
}

func isWhitespaceOnlyInline(in Inline) bool {
	if in.Type != InlineText && in.Type != InlineLink {
		return false
	}
	return strings.TrimSpace(in.Text) == ""
}

// trimInlineEdges removes whitespace and breaks from the start and end of an
// inline run while preserving meaningful interior spacing.
func trimInlineEdges(inlines []Inline) []Inline {
	out := append([]Inline(nil), inlines...)

	for len(out) > 0 {
		first := &out[0]
		if first.Type == InlineBreak {
			out = out[1:]
			continue
		}
		if first.Type != InlineText && first.Type != InlineLink {
			break
		}
		first.Text = strings.TrimLeftFunc(first.Text, unicode.IsSpace)
		if first.Text == "" {
			out = out[1:]
			continue
		}
		break
	}

	for len(out) > 0 {
		last := &out[len(out)-1]
		if last.Type == InlineBreak {
			out = out[:len(out)-1]
			continue
		}
		if last.Type != InlineText && last.Type != InlineLink {
			break
		}
		last.Text = strings.TrimRightFunc(last.Text, unicode.IsSpace)
		if last.Text == "" {
			out = out[:len(out)-1]
			continue
		}
		break
	}
	return out
}

func collapseWhitespace(s string) string {
	var sb strings.Builder
	inSpace := false
	for _, r := range s {
		if unicode.IsSpace(r) {
			if !inSpace {
				sb.WriteByte(' ')
				inSpace = true
			}
			continue
		}
		inSpace = false
		sb.WriteRune(r)
	}
	return sb.String()
}

func normalizedCodeText(n *html.Node) string {
	text := preText(n)
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	return strings.Trim(text, "\n")
}

// preText keeps code text while turning line-wrapper elements into newlines.
// This handles pre blocks whose source uses containers instead of literal
// newlines, without emitting nested <p> elements into the code.
func preText(n *html.Node) string {
	var sb strings.Builder
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		switch child.Type {
		case html.TextNode:
			sb.WriteString(child.Data)
		case html.ElementNode:
			tag := strings.ToLower(child.Data)
			switch {
			case tag == "br":
				sb.WriteString("\n")
			case tag == "code":
				sb.WriteString(preText(child))
			case preBlockTags[tag]:
				if sb.Len() > 0 && !strings.HasSuffix(sb.String(), "\n") {
					sb.WriteString("\n")
				}
				inner := preText(child)
				sb.WriteString(inner)
				if inner != "" && !strings.HasSuffix(inner, "\n") {
					sb.WriteString("\n")
				}
			default:
				sb.WriteString(preText(child))
			}
		}
	}
	return sb.String()
}

var preBlockTags = map[string]bool{
	"div": true, "p": true, "section": true, "article": true,
	"li": true, "blockquote": true, "figure": true, "figcaption": true,
	"tr": true, "td": true, "th": true, "table": true,
}

func codeLanguage(n *html.Node) string {
	candidates := []*html.Node{n}
	if code := firstDescendant(n, "code"); code != nil {
		candidates = append(candidates, code)
	}
	for _, candidate := range candidates {
		for _, field := range strings.Fields(attr(candidate, "class")) {
			lower := strings.ToLower(field)
			if strings.HasPrefix(lower, "language-") {
				return strings.TrimPrefix(lower, "language-")
			}
			if strings.HasPrefix(lower, "lang-") {
				return strings.TrimPrefix(lower, "lang-")
			}
		}
	}
	return ""
}

func firstDescendant(n *html.Node, tag string) *html.Node {
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if child.Type != html.ElementNode {
			continue
		}
		if strings.EqualFold(child.Data, tag) {
			return child
		}
		if found := firstDescendant(child, tag); found != nil {
			return found
		}
	}
	return nil
}

func hasImageDescendant(n *html.Node) bool {
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if child.Type != html.ElementNode {
			continue
		}
		if strings.EqualFold(child.Data, "img") || hasImageDescendant(child) {
			return true
		}
	}
	return false
}

func attr(n *html.Node, name string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, name) {
			return strings.TrimSpace(a.Val)
		}
	}
	return ""
}

func removeDuplicateTitle(blocks []Block, title string) []Block {
	if len(blocks) == 0 || blocks[0].Type != BlockHeading {
		return blocks
	}
	if normalizeTitle(blocks[0].Text) == "" || normalizeTitle(blocks[0].Text) != normalizeTitle(title) {
		return blocks
	}
	return blocks[1:]
}

func normalizeTitle(s string) string {
	return strings.ToLower(strings.Join(strings.Fields(s), " "))
}

func assignBlockIDs(blocks []Block, counter *int) {
	for i := range blocks {
		*counter = *counter + 1
		blocks[i].ID = fmt.Sprintf("b%d", *counter)
		assignBlockIDs(blocks[i].Children, counter)
	}
}
