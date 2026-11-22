package document

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func readFixture(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	return string(data)
}

func walkBlocks(blocks []Block, fn func(Block)) {
	for _, b := range blocks {
		fn(b)
		walkBlocks(b.Children, fn)
	}
}

func blockByType(blocks []Block, typ string) (Block, bool) {
	var found Block
	ok := false
	walkBlocks(blocks, func(b Block) {
		if !ok && b.Type == typ {
			found = b
			ok = true
		}
	})
	return found, ok
}

func textsByType(blocks []Block, typ string) []string {
	var out []string
	walkBlocks(blocks, func(b Block) {
		if b.Type == typ {
			out = append(out, b.Text)
		}
	})
	return out
}

func inlineByText(inlines []Inline, text string) (Inline, bool) {
	for _, in := range inlines {
		if in.Text == text {
			return in, true
		}
	}
	return Inline{}, false
}

func hasMark(marks []string, want string) bool {
	for _, mark := range marks {
		if mark == want {
			return true
		}
	}
	return false
}

func TestFromHTML_SemanticArticle(t *testing.T) {
	html := `<article>
		<h2>Setup</h2>
		<p>Install <code>slate</code> and read <a href="https://example.com/docs">the <strong>docs</strong></a>. <em>Careful</em> with flags.</p>
		<blockquote><p>Quoted paragraph.</p></blockquote>
		<ul>
			<li>First</li>
			<li>Second
				<ol><li>Nested</li></ol>
			</li>
		</ul>
		<pre><code class="language-go">if err != nil {
	return err
}</code></pre>
		<figure>
			<img src="https://example.com/chart.png" alt="Latency chart">
			<figcaption>p99 before and after the fix.</figcaption>
		</figure>
		<hr>
		<table>
			<thead><tr><th>Rate</th><th>p99</th></tr></thead>
			<tbody><tr><td>148/s</td><td>2.06s</td></tr></tbody>
		</table>
	</article>`

	doc, err := FromHTML(html, "Unrelated Title")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	if doc.Version != Version {
		t.Fatalf("version = %d, want %d", doc.Version, Version)
	}

	heading, ok := blockByType(doc.Blocks, BlockHeading)
	if !ok {
		t.Fatal("missing heading block")
	}
	if heading.Level != 2 || heading.Text != "Setup" {
		t.Errorf("heading = level %d text %q", heading.Level, heading.Text)
	}

	paragraph, ok := blockByType(doc.Blocks, BlockParagraph)
	if !ok {
		t.Fatal("missing paragraph block")
	}
	wantText := "Install slate and read the docs. Careful with flags."
	if paragraph.Text != wantText {
		t.Errorf("paragraph text = %q, want %q", paragraph.Text, wantText)
	}
	if link, ok := inlineByText(paragraph.Inlines, "docs"); !ok || link.Type != InlineLink || link.Href != "https://example.com/docs" {
		t.Errorf("missing link inline: %+v", paragraph.Inlines)
	} else if !hasMark(link.Marks, MarkBold) {
		t.Errorf("link marks = %v, want bold inherited through link", link.Marks)
	}
	if code, ok := inlineByText(paragraph.Inlines, "slate"); !ok || !hasMark(code.Marks, MarkCode) {
		t.Errorf("missing inline code mark: %+v", paragraph.Inlines)
	}
	if emphasis, ok := inlineByText(paragraph.Inlines, "Careful"); !ok || !hasMark(emphasis.Marks, MarkItalic) {
		t.Errorf("missing italic mark: %+v", paragraph.Inlines)
	}

	quote, ok := blockByType(doc.Blocks, BlockQuote)
	if !ok {
		t.Fatal("missing quote block")
	}
	if len(quote.Children) != 1 || quote.Children[0].Type != BlockParagraph || quote.Children[0].Text != "Quoted paragraph." {
		t.Errorf("quote children = %+v", quote.Children)
	}

	list, ok := blockByType(doc.Blocks, BlockList)
	if !ok {
		t.Fatal("missing list block")
	}
	if list.Ordered || len(list.Children) != 2 {
		t.Fatalf("list = ordered %v, children %d", list.Ordered, len(list.Children))
	}
	if list.Children[1].Text != "Second" {
		t.Errorf("second item text = %q", list.Children[1].Text)
	}
	if len(list.Children[1].Children) != 1 {
		t.Fatalf("second item children = %+v", list.Children[1].Children)
	}
	nested := list.Children[1].Children[0]
	if nested.Type != BlockList || !nested.Ordered || len(nested.Children) != 1 || nested.Children[0].Text != "Nested" {
		t.Errorf("nested list = %+v", nested)
	}

	code, ok := blockByType(doc.Blocks, BlockCode)
	if !ok {
		t.Fatal("missing code block")
	}
	if code.Language != "go" {
		t.Errorf("code language = %q, want go", code.Language)
	}
	wantCode := "if err != nil {\n\treturn err\n}"
	if code.Text != wantCode {
		t.Errorf("code text = %q, want %q", code.Text, wantCode)
	}

	image, ok := blockByType(doc.Blocks, BlockImage)
	if !ok {
		t.Fatal("missing image block")
	}
	if image.Src != "https://example.com/chart.png" || image.Alt != "Latency chart" {
		t.Errorf("image = src %q alt %q", image.Src, image.Alt)
	}
	if image.Text != "p99 before and after the fix." {
		t.Errorf("image caption text = %q", image.Text)
	}
	if strings.Contains(image.Text, "Latency chart") {
		t.Error("image alt text leaked into canonical text")
	}

	if _, ok := blockByType(doc.Blocks, BlockDivider); !ok {
		t.Error("missing divider block")
	}

	table, ok := blockByType(doc.Blocks, BlockTable)
	if !ok {
		t.Fatal("missing table block")
	}
	if len(table.Children) != 2 {
		t.Fatalf("table rows = %d, want 2", len(table.Children))
	}
	headerRow := table.Children[0]
	if headerRow.Type != BlockTableRow || len(headerRow.Children) != 2 {
		t.Fatalf("header row = %+v", headerRow)
	}
	if !headerRow.Children[0].Header || headerRow.Children[0].Text != "Rate" {
		t.Errorf("header cell = %+v", headerRow.Children[0])
	}
	if headerRow.Children[1].Header != true {
		t.Error("second header cell lost its header flag")
	}
	bodyRow := table.Children[1]
	if bodyRow.Children[0].Header {
		t.Error("body cell marked as header")
	}
	if bodyRow.Children[0].Text != "148/s" {
		t.Errorf("body cell text = %q", bodyRow.Children[0].Text)
	}
	if bodyRow.Children[0].ColSpan != 1 || bodyRow.Children[0].RowSpan != 1 {
		t.Errorf("default spans = %d/%d, want 1/1", bodyRow.Children[0].ColSpan, bodyRow.Children[0].RowSpan)
	}
}

func TestFromHTML_OldStyleLayoutPage(t *testing.T) {
	html := readFixture(t, "old-style-normalized.html")

	doc, err := FromHTML(html, "How to Do Great Work")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}

	if _, ok := blockByType(doc.Blocks, BlockTable); ok {
		t.Error("layout table was converted into a data table")
	}
	if _, ok := blockByType(doc.Blocks, BlockImage); ok {
		t.Error("decorative images inside the layout table leaked into the document")
	}
	if _, ok := blockByType(doc.Blocks, BlockHeading); ok {
		t.Error("duplicate title heading was not removed")
	}

	paragraphs := textsByType(doc.Blocks, BlockParagraph)
	joined := strings.Join(paragraphs, "\n")
	for _, want := range []string{
		"The first thing to do is to decide what to work on.",
		"Then work on it with intensity.",
		"Most people stop too early, just before the interesting part.",
		"Read related essays when you get stuck.",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing paragraph %q in %q", want, paragraphs)
		}
	}
	if !containsExact(paragraphs, "Most people stop too early, just before the interesting part.") {
		t.Errorf("repeated br did not create a standalone paragraph: %q", paragraphs)
	}

	foundLink := false
	walkBlocks(doc.Blocks, func(b Block) {
		for _, in := range b.Inlines {
			if in.Type == InlineLink && in.Href == "https://example.com/essays" && in.Text == "related essays" {
				foundLink = true
			}
		}
	})
	if !foundLink {
		t.Error("meaningful article link was lost")
	}

	ids := collectIDs(doc.Blocks)
	if len(ids) == 0 {
		t.Fatal("document has no blocks")
	}
	for i, id := range ids {
		want := "b" + itoa(i+1)
		if id != want {
			t.Errorf("block id[%d] = %q, want %q", i, id, want)
		}
	}
}

func containsExact(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func collectIDs(blocks []Block) []string {
	var ids []string
	walkBlocks(blocks, func(b Block) { ids = append(ids, b.ID) })
	return ids
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var digits []byte
	for n > 0 {
		digits = append([]byte{byte('0' + n%10)}, digits...)
		n /= 10
	}
	return string(digits)
}

func TestFromHTML_RepeatedBreaks(t *testing.T) {
	doc, err := FromHTML(`<p>One<br><br>Two<br><br><br>Three</p>`, "")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	got := textsByType(doc.Blocks, BlockParagraph)
	want := []string{"One", "Two", "Three"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("paragraphs = %#v, want %#v", got, want)
	}

	doc, err = FromHTML(`<p>Line one<br>Line two</p>`, "")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	got = textsByType(doc.Blocks, BlockParagraph)
	if !reflect.DeepEqual(got, []string{"Line one\nLine two"}) {
		t.Errorf("single br paragraphs = %#v", got)
	}
}

func TestFromHTML_DuplicateTitleRemoval(t *testing.T) {
	doc, err := FromHTML(`<h1>How   to Do Great Work</h1><p>Body text.</p>`, "  how to do great work ")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	if _, ok := blockByType(doc.Blocks, BlockHeading); ok {
		t.Error("matching first heading was not removed")
	}
	if len(doc.Blocks) != 1 || doc.Blocks[0].Text != "Body text." {
		t.Errorf("blocks = %+v", doc.Blocks)
	}

	doc, err = FromHTML(`<p>Intro.</p><h1>Same Title</h1>`, "Same Title")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	if _, ok := blockByType(doc.Blocks, BlockHeading); !ok {
		t.Error("non-leading heading was removed")
	}
}

func TestFromHTML_UnsupportedElementsPreserveText(t *testing.T) {
	doc, err := FromHTML(`<p>Keep <span>this</span> <marquee>text</marquee>.</p>`, "")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	texts := textsByType(doc.Blocks, BlockParagraph)
	if len(texts) != 1 || texts[0] != "Keep this text." {
		t.Errorf("paragraphs = %#v", texts)
	}
}

func TestFromHTML_EmptyContent(t *testing.T) {
	for _, html := range []string{"", "   ", "<p>   </p>", "<!-- comment -->"} {
		doc, err := FromHTML(html, "")
		if err != nil {
			t.Fatalf("FromHTML(%q): %v", html, err)
		}
		if len(doc.Blocks) != 0 {
			t.Errorf("FromHTML(%q) produced blocks: %+v", html, doc.Blocks)
		}
		if err := doc.Validate(); err != nil {
			t.Errorf("empty document failed validation: %v", err)
		}
	}
}

func TestFromHTML_Unicode(t *testing.T) {
	doc, err := FromHTML(`<p>Hello 👋 naïve é — 日本語.</p>`, "")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	if len(doc.Blocks) != 1 || doc.Blocks[0].Text != "Hello 👋 naïve é — 日本語." {
		t.Fatalf("unicode text = %+v", doc.Blocks)
	}
	if got := UTF16Length(doc.Blocks[0].Text); got != 24 {
		t.Errorf("UTF16Length = %d, want 24", got)
	}
}

func TestUTF16Length(t *testing.T) {
	cases := []struct {
		text string
		want int
	}{
		{"", 0},
		{"abc", 3},
		{"👋", 2},
		{"a👋b", 4},
		{"e\u0301", 2},
		{"日本語", 3},
	}
	for _, tc := range cases {
		if got := UTF16Length(tc.text); got != tc.want {
			t.Errorf("UTF16Length(%q) = %d, want %d", tc.text, got, tc.want)
		}
	}
}

func TestPlainText(t *testing.T) {
	doc, err := FromHTML(readFixture(t, "old-style-normalized.html"), "How to Do Great Work")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	text := doc.PlainText()
	if !strings.Contains(text, "The first thing to do is to decide what to work on.") {
		t.Error("plain text lost prose")
	}
	if !strings.Contains(text, "related essays") {
		t.Error("plain text lost link text")
	}
	if strings.Contains(text, "Logo") {
		t.Error("plain text contains decorative image alt text")
	}
}

func validDocument() *Document {
	return &Document{
		Version: Version,
		Blocks: []Block{{
			ID:      "b1",
			Type:    BlockParagraph,
			Text:    "Hello world",
			Inlines: []Inline{{Type: InlineText, Text: "Hello world"}},
		}},
	}
}

func TestDocumentValidate(t *testing.T) {
	if err := validDocument().Validate(); err != nil {
		t.Fatalf("valid document rejected: %v", err)
	}

	cases := []struct {
		name   string
		mutate func(*Document)
	}{
		{"unsupported version", func(d *Document) { d.Version = Version + 1 }},
		{"missing version", func(d *Document) { d.Version = 0 }},
		{"missing id", func(d *Document) { d.Blocks[0].ID = "" }},
		{"duplicate id", func(d *Document) {
			d.Blocks = append(d.Blocks, Block{
				ID:      "b1",
				Type:    BlockParagraph,
				Text:    "Again",
				Inlines: []Inline{{Type: InlineText, Text: "Again"}},
			})
		}},
		{"unknown block type", func(d *Document) { d.Blocks[0].Type = "html" }},
		{"canonical text mismatch", func(d *Document) { d.Blocks[0].Text = "Something else" }},
		{"bad heading level", func(d *Document) {
			d.Blocks[0].Type = BlockHeading
			d.Blocks[0].Level = 7
		}},
		{"unknown inline type", func(d *Document) { d.Blocks[0].Inlines[0].Type = "html" }},
		{"unknown mark", func(d *Document) { d.Blocks[0].Inlines[0].Marks = []string{"underline"} }},
		{"unsafe image src", func(d *Document) {
			d.Blocks = []Block{{ID: "b1", Type: BlockImage, Src: "javascript:alert(1)"}}
		}},
		{"list child must be list item", func(d *Document) {
			d.Blocks = []Block{{ID: "b1", Type: BlockList, Children: []Block{{
				ID:      "b2",
				Type:    BlockParagraph,
				Text:    "Not an item",
				Inlines: []Inline{{Type: InlineText, Text: "Not an item"}},
			}}}}
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := validDocument()
			tc.mutate(d)
			if err := d.Validate(); err == nil {
				t.Error("invalid document passed validation")
			}
		})
	}
}

func TestMarshalRoundTripPreservesBlockIDs(t *testing.T) {
	doc, err := FromHTML(readFixture(t, "old-style-normalized.html"), "How to Do Great Work")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	data, err := Marshal(doc)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	loaded, err := Unmarshal(data)
	if err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if !reflect.DeepEqual(doc, loaded) {
		t.Errorf("round trip changed document:\noriginal: %+v\nloaded: %+v", doc, loaded)
	}
	if !reflect.DeepEqual(collectIDs(doc.Blocks), collectIDs(loaded.Blocks)) {
		t.Error("block IDs changed across serialization")
	}
}

func TestUnmarshalRejectsInvalidDocuments(t *testing.T) {
	cases := []string{
		`{`,
		`{"version":0,"blocks":[]}`,
		`{"version":2,"blocks":[]}`,
		`{"version":1,"blocks":[{"id":"b1","type":"paragraph","text":"Hi"}]}`,
	}
	for _, input := range cases {
		if _, err := Unmarshal([]byte(input)); err == nil {
			t.Errorf("Unmarshal(%s) succeeded, want error", input)
		}
	}
}

func TestFromHTML_PreservesTableSpans(t *testing.T) {
	doc, err := FromHTML(`<table><tr><th colspan="2">Wide</th></tr><tr><td rowspan="2">A</td><td>B</td></tr></table>`, "")
	if err != nil {
		t.Fatalf("FromHTML: %v", err)
	}
	table, ok := blockByType(doc.Blocks, BlockTable)
	if !ok {
		t.Fatal("missing table")
	}
	if table.Children[0].Children[0].ColSpan != 2 {
		t.Errorf("colspan = %d, want 2", table.Children[0].Children[0].ColSpan)
	}
	if table.Children[1].Children[0].RowSpan != 2 {
		t.Errorf("rowspan = %d, want 2", table.Children[1].Children[0].RowSpan)
	}
}
