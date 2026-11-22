package article

import (
	"math"
	"net/url"
	"strconv"
	"strings"
)

const (
	// Candidates need a floor of real text before they are considered; a
	// two-word teaser is never an article body.
	minCandidateWords = 100
	// Below this many characters of extracted text the page is treated as
	// having no usable content (client-rendered SPAs, non-articles).
	minContentTextLength = 120
)

// ContentExtractor locates the article body inside a parsed page, cleans it,
// normalizes it to a small HTML whitelist, and produces plain text.
type ContentExtractor struct{}

func newContentExtractor() *ContentExtractor {
	return &ContentExtractor{}
}

/*
 * stage: locate the article root
 */

type candidate struct {
	sel   *goquerySelection
	score float64
}

// FindArticleRoot picks the element most likely to hold the article body.
// It scores semantic containers (article, main, [role=main]) and common
// class/id patterns, preferring the deepest near-equal candidate so a
// wrapper around the content does not win over the content itself.
func (e *ContentExtractor) FindArticleRoot(doc *goqueryDocument) *goquerySelection {
	var cands []candidate
	seen := make(map[*htmlNode]bool)

	add := func(sel *goquerySelection, bonus float64) {
		if sel.Length() == 0 {
			return
		}
		sel.Each(func(_ int, s *goquerySelection) {
			node := s.Nodes[0]
			if seen[node] {
				return
			}
			// Containers that live inside page chrome are never the body.
			if s.ParentsFiltered("nav, aside, footer, header").Length() > 0 {
				return
			}
			seen[node] = true
			cands = append(cands, candidate{sel: s, score: e.scoreCandidate(s, bonus)})
		})
	}

	// 1. Semantic containers, most specific first.
	add(doc.Find("article"), 30)
	add(doc.Find("main, [role=main]"), 20)

	// 2. Common CMS class/id conventions.
	doc.Find("div[id], div[class], section[id], section[class]").Each(func(_ int, s *goquerySelection) {
		if classIDHint(s) {
			add(s, 15)
		}
	})

	// 3. Pick the best candidate that is not a wrapper around an
	// almost-as-good candidate (parents inherit the child's text, so raw
	// score alone would favor big wrappers).
	var best *candidate
	for i := range cands {
		c := cands[i]
		wrapper := false
		for j := range cands {
			other := cands[j]
			if &cands[j] == &cands[i] || other.score < 0.85*c.score {
				continue
			}
			if c.sel.HasNodes(other.sel.Nodes...).Length() > 0 {
				wrapper = true
				break
			}
		}
		if !wrapper && (best == nil || c.score > best.score) {
			best = &cands[i]
		}
	}
	if best != nil && best.score > 0 {
		return best.sel
	}

	// 4. Brute force: the textiest div/section on the page.
	fallback := e.findTextiestContainer(doc)
	if fallback != nil {
		return fallback
	}
	return doc.Find("body").First()
}

// scoreCandidate estimates how article-like an element is: lots of text and
// paragraphs, few links and forms.
func (e *ContentExtractor) scoreCandidate(s *goquerySelection, semanticBonus float64) float64 {
	text := s.Text()
	words := CountWords(text)
	if words == 0 {
		return 0
	}
	textLen := len(strings.TrimSpace(text))
	linkLen := len(strings.TrimSpace(s.Find("a").Text()))
	linkDensity := 0.0
	if textLen > 0 {
		linkDensity = float64(linkLen) / float64(textLen)
	}

	score := float64(words) * (1 - linkDensity)
	score += float64(s.Find("p").Length()) * 10
	score += float64(s.Find("h1,h2,h3,h4,h5,h6").Length()) * 5
	score += float64(s.Find("pre").Length()) * 6
	score += float64(s.Find("img").Length()) * 2

	// Commas correlate with prose (Readability's classic signal).
	commas := strings.Count(text, ",") + strings.Count(text, "，")
	score += math.Min(float64(commas)/10, 30)

	if linkDensity > 0.5 {
		score *= 0.3 // link farm / nav-like
	}
	return score + semanticBonus
}

// findTextiestContainer scans all div/section/article elements and returns
// the one with the most (non-link) text, for pages with unusual markup.
func (e *ContentExtractor) findTextiestContainer(doc *goqueryDocument) *goquerySelection {
	var best *goquerySelection
	bestLen := 0
	doc.Find("div, section, article").Each(func(_ int, s *goquerySelection) {
		if s.ParentsFiltered("nav, aside, footer, header").Length() > 0 {
			return
		}
		text := strings.TrimSpace(s.Text())
		if len(text) < minContentTextLength || len(text) <= bestLen {
			return
		}
		linkLen := len(strings.TrimSpace(s.Find("a").Text()))
		if float64(linkLen)/float64(len(text)) > 0.5 {
			return
		}
		best = s
		bestLen = len(text)
	})
	return best
}

// classIDHint reports whether the element's id or class looks like an
// article content container.
func classIDHint(s *goquerySelection) bool {
	v, _ := s.Attr("class")
	id, _ := s.Attr("id")
	hay := strings.ToLower(v + " " + id)
	if hay == " " {
		return false
	}
	for _, token := range []string{
		"article", "post", "entry", "story", "content", "body", "blog",
		"main", "text", " prose",
	} {
		if strings.Contains(hay, token) {
			return true
		}
	}
	return false
}

/*
 * stage: clean
 */

const noisySelector = "script, style, noscript, template, iframe, form, button, " +
	"input, select, textarea, nav, header, footer, aside, svg, link, meta, object, embed"

// noisePattern matches class/id fragments of blocks that are never part of
// an article body: ads, sharing widgets, comments, newsletter prompts…
// (Case-insensitive matching only; mixing i/s flags in one selector list
// silently matches nothing in the CSS selector engine we use.)
const noisePattern = `[class*="advert" i],[id*="advert" i],` +
	`[class*="sponsor" i],[id*="sponsor" i],[class*="promo" i],[id*="promo" i],` +
	`[class*="banner" i],[id*="banner" i],[class*="newsletter" i],[id*="newsletter" i],` +
	`[class*="subscribe" i],[id*="subscribe" i],[class*="signup" i],[id*="signup" i],` +
	`[class*="share" i],[id*="share" i],[class*="social" i],[id*="social" i],` +
	`[class*="related" i],[id*="related" i],[class*="recommended" i],[id*="recommended" i],` +
	`[class*="comment" i],[id*="comment" i],[class*="popup" i],[id*="popup" i],` +
	`[class*="modal" i],[id*="modal" i],[class*="cookie" i],[id*="cookie" i],` +
	`[class*="consent" i],[id*="consent" i],[class*="paywall" i],[id*="paywall" i],` +
	`[class*="breadcrumb" i],[id*="breadcrumb" i],[class*="sidebar" i],[id*="sidebar" i],` +
	`[class*="widget" i],[id*="widget" i],[class*="byline" i],[class*="author-box" i]`

// Clean strips non-content elements from the article root in place.
func (e *ContentExtractor) Clean(root *goquerySelection) {
	root.Find(noisySelector).Remove()
	root.Find(noisePattern).Remove()
	removeTrackingPixels(root)
}

// removeTrackingPixels drops obvious tracking and spacer images while the
// original DOM still carries dimensions and styling attributes. Normalization
// strips those attributes, so this must happen before Normalize.
func removeTrackingPixels(root *goquerySelection) {
	root.Find("img").Each(func(_ int, img *goquerySelection) {
		if isTrackingPixel(img) {
			img.Remove()
		}
	})
}

func isTrackingPixel(img *goquerySelection) bool {
	src := strings.TrimSpace(imageAttr(img, "src"))
	if src == "" {
		return true
	}

	width := imageDimension(img, "width")
	height := imageDimension(img, "height")
	if (width > 0 && width <= 2) || (height > 0 && height <= 2) {
		return true
	}

	haystack := strings.ToLower(strings.Join([]string{
		src,
		imageAttr(img, "class"),
		imageAttr(img, "id"),
		imageAttr(img, "alt"),
	}, " "))
	for _, token := range []string{
		"tracking-pixel", "tracking_pixel", "pixel.gif", "pixel.png",
		"spacer", "beacon", "1x1", "blank.gif", "transparent.gif",
	} {
		if strings.Contains(haystack, token) {
			return true
		}
	}
	return false
}

func imageAttr(img *goquerySelection, name string) string {
	value, _ := img.Attr(name)
	return value
}

func imageDimension(img *goquerySelection, name string) int {
	if raw, ok := img.Attr(name); ok {
		if n, ok := parseCSSDimension(raw); ok {
			return n
		}
	}
	style, _ := img.Attr("style")
	for _, declaration := range strings.Split(style, ";") {
		property, value, ok := strings.Cut(declaration, ":")
		if !ok || !strings.EqualFold(strings.TrimSpace(property), name) {
			continue
		}
		if n, ok := parseCSSDimension(value); ok {
			return n
		}
	}
	return 0
}

func parseCSSDimension(raw string) (int, bool) {
	raw = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(raw)), "px")
	n, err := strconv.Atoi(raw)
	if err != nil {
		return 0, false
	}
	return n, true
}

/*
 * normalize
 */

var allowedTags = map[string]bool{
	"p": true, "h1": true, "h2": true, "h3": true, "h4": true, "h5": true, "h6": true,
	"blockquote": true, "ul": true, "ol": true, "li": true,
	"pre": true, "code": true,
	"a": true, "strong": true, "b": true, "em": true, "i": true,
	"u": true, "s": true, "del": true, "ins": true, "mark": true,
	"small": true, "sub": true, "sup": true,
	"img": true, "figure": true, "figcaption": true,
	"hr": true, "br": true, "time": true,
	"table": true, "thead": true, "tbody": true, "tfoot": true,
	"tr": true, "th": true, "td": true,
}

// blockTags are elements whose removal should not visually merge surrounding
// content; unknown block-level elements are unwrapped or turned into <p>.
var blockTags = map[string]bool{
	"p": true, "h1": true, "h2": true, "h3": true, "h4": true, "h5": true, "h6": true,
	"blockquote": true, "ul": true, "ol": true, "li": true,
	"pre": true, "figure": true, "figcaption": true, "table": true,
	"div": true, "section": true, "article": true, "main": true,
	"header": true, "footer": true, "aside": true, "nav": true, "hr": true,
}

// Normalize rewrites the cleaned subtree as whitelisted HTML:
//   - only known-good tags are kept (unknown block containers become <p>
//     when they directly hold text, otherwise they are unwrapped),
//   - all attributes are dropped except safe ones (href/src/title/alt,
//     datetime, colspan/rowspan, class on code/pre for highlighting later),
//   - link and image URLs are resolved against the page URL and restricted
//     to http(s) (plus mailto: links), defeating javascript: tricks.
func (e *ContentExtractor) Normalize(root *goquerySelection, baseURL string) string {
	base, err := url.Parse(baseURL)
	if err != nil {
		base = nil
	}
	var sb strings.Builder
	renderChildren(&sb, root.Nodes[0], base)
	return strings.TrimSpace(sb.String())
}

func renderNode(sb *strings.Builder, n *htmlNode, base *urlURL) {
	switch n.Type {
	case htmlNodeText:
		sb.WriteString(htmlEscapeString(n.Data))
		return
	case htmlNodeElement:
		// fall through to tag handling below
	default: // comments, doctype, document
		if n.Type == htmlNodeDocument {
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				renderNode(sb, c, base)
			}
		}
		return
	}

	tag := strings.ToLower(n.Data)

	if !allowedTags[tag] {
		renderUnknown(sb, n, tag, base)
		return
	}

	// Drop empty paragraphs/headings/quotes: they only add noise.
	if prunable(tag) && !subtreeHasContent(n) {
		return
	}

	attrs := writeAttrs(n, tag, base)

	// Void elements have no closing tag; images need a usable src.
	if voidTags[tag] {
		if tag == "img" && !strings.Contains(attrs, " src=") {
			return
		}
		sb.WriteString("<")
		sb.WriteString(tag)
		sb.WriteString(attrs)
		sb.WriteString(">")
		return
	}

	sb.WriteString("<")
	sb.WriteString(tag)
	sb.WriteString(attrs)
	sb.WriteString(">")
	if tag == "pre" {
		renderPreContent(sb, n, base)
		sb.WriteString("</pre>")
		return
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		renderNode(sb, c, base)
	}
	sb.WriteString("</")
	sb.WriteString(tag)
	sb.WriteString(">")
}

// renderPreContent keeps code text intact and converts line-wrapper elements
// used by older sites into newlines instead of normalizing them into <p>
// elements inside <pre>.
func renderPreContent(sb *strings.Builder, n *htmlNode, base *urlURL) {
	meaningful := 0
	var onlyCode *htmlNode
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == htmlNodeText && strings.TrimSpace(c.Data) == "" {
			continue
		}
		meaningful++
		if meaningful == 1 && c.Type == htmlNodeElement && strings.EqualFold(c.Data, "code") {
			onlyCode = c
		} else {
			onlyCode = nil
		}
	}

	if onlyCode != nil {
		sb.WriteString("<code")
		sb.WriteString(writeAttrs(onlyCode, "code", base))
		sb.WriteString(">")
		sb.WriteString(htmlEscapeString(preText(onlyCode)))
		sb.WriteString("</code>")
		return
	}
	sb.WriteString(htmlEscapeString(preText(n)))
}

func preText(n *htmlNode) string {
	var sb strings.Builder
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		switch c.Type {
		case htmlNodeText:
			sb.WriteString(c.Data)
		case htmlNodeElement:
			tag := strings.ToLower(c.Data)
			switch {
			case tag == "br":
				sb.WriteString("\n")
			case tag == "code":
				sb.WriteString(preText(c))
			case preLineTags[tag]:
				if sb.Len() > 0 && !strings.HasSuffix(sb.String(), "\n") {
					sb.WriteString("\n")
				}
				inner := preText(c)
				sb.WriteString(inner)
				if inner != "" && !strings.HasSuffix(inner, "\n") {
					sb.WriteString("\n")
				}
			default:
				sb.WriteString(preText(c))
			}
		}
	}
	return sb.String()
}

var preLineTags = map[string]bool{
	"div": true, "p": true, "section": true, "article": true,
	"li": true, "blockquote": true, "figure": true, "figcaption": true,
	"tr": true, "td": true, "th": true, "table": true,
}

// voidTags are self-closing elements: they must never get a closing tag.
var voidTags = map[string]bool{
	"br": true, "hr": true, "img": true,
}

// renderUnknown handles non-whitelisted tags: block containers are unwrapped
// (or become <p> when they hold direct inline text); inline tags keep only
// their text. Void tags and media are dropped.
func renderUnknown(sb *strings.Builder, n *htmlNode, tag string, base *urlURL) {
	if blockTags[tag] {
		if hasBlockChild(n) {
			// Container with structural children: unwrap.
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				renderNode(sb, c, base)
			}
		} else if subtreeHasContent(n) {
			// Direct inline text: keep it as a paragraph.
			sb.WriteString("<p>")
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				renderNode(sb, c, base)
			}
			sb.WriteString("</p>")
		}
		return
	}

	// Inline or exotic: unwrap (text survives), except void/media elements.
	switch tag {
	case "img", "picture", "source", "canvas", "video", "audio", "map", "area":
		return
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		renderNode(sb, c, base)
	}
}

// writeAttrs serializes the safe attribute subset for one tag.
func writeAttrs(n *htmlNode, tag string, base *urlURL) string {
	var attrs []string
	for _, a := range n.Attr {
		key := strings.ToLower(a.Key)
		val := strings.TrimSpace(a.Val)
		switch {
		case tag == "a" && key == "href":
			if href := sanitizeURL(val, base, true); href != "" {
				attrs = append(attrs, ` href="`+htmlEscapeString(href)+`"`)
			}
		case tag == "img" && key == "src":
			if src := sanitizeURL(val, base, false); src != "" {
				attrs = append(attrs, ` src="`+htmlEscapeString(src)+`"`)
			}
		case key == "title" && (tag == "a" || tag == "img" || tag == "abbr"):
			attrs = append(attrs, ` title="`+htmlEscapeString(val)+`"`)
		case tag == "img" && key == "alt":
			attrs = append(attrs, ` alt="`+htmlEscapeString(val)+`"`)
		case tag == "time" && key == "datetime":
			attrs = append(attrs, ` datetime="`+htmlEscapeString(val)+`"`)
		case (tag == "td" || tag == "th") && (key == "colspan" || key == "rowspan"):
			attrs = append(attrs, ` `+key+`="`+htmlEscapeString(val)+`"`)
		case (tag == "code" || tag == "pre") && key == "class":
			// Kept for future syntax highlighting; inert without CSS.
			attrs = append(attrs, ` class="`+htmlEscapeString(val)+`"`)
		}
	}
	return strings.Join(attrs, "")
}

// sanitizeURL resolves a URL against the page URL and enforces safe schemes.
// allowMailto applies to link hrefs only.
func sanitizeURL(raw string, base *urlURL, allowMailto bool) string {
	if raw == "" {
		return ""
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	if base != nil {
		parsed = base.ResolveReference(parsed)
	}
	switch parsed.Scheme {
	case "http", "https":
		return parsed.String()
	case "mailto":
		if allowMailto {
			return parsed.String()
		}
		return ""
	default:
		return ""
	}
}

func hasBlockChild(n *htmlNode) bool {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == htmlNodeElement && blockTags[strings.ToLower(c.Data)] {
			return true
		}
	}
	return false
}

// subtreeHasContent reports whether a node contains any non-whitespace text
// or an image.
func subtreeHasContent(n *htmlNode) bool {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		switch c.Type {
		case htmlNodeText:
			if strings.TrimSpace(c.Data) != "" {
				return true
			}
		case htmlNodeElement:
			if strings.EqualFold(c.Data, "img") {
				return true
			}
			if subtreeHasContent(c) {
				return true
			}
		}
	}
	return false
}

func prunable(tag string) bool {
	switch tag {
	case "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li", "figcaption":
		return true
	}
	return false
}

/*
 * stage: plain text
 */

// Text renders the subtree as plain text: block elements are separated by
// blank lines, list items by newlines. Used for word count, reading time,
// search and later highlighting.
func (e *ContentExtractor) Text(root *goquerySelection) string {
	var sb strings.Builder
	textNode(&sb, root.Nodes[0])
	return strings.TrimSpace(sb.String())
}

func textNode(sb *strings.Builder, n *htmlNode) {
	switch n.Type {
	case htmlNodeText:
		sb.WriteString(n.Data)
	case htmlNodeElement:
		tag := strings.ToLower(n.Data)
		switch tag {
		case "br":
			sb.WriteString("\n")
			return
		case "hr":
			sb.WriteString("\n\n")
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			textNode(sb, c)
		}
		switch tag {
		case "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "li", "figcaption", "tr":
			sb.WriteString("\n\n")
		}
	case htmlNodeDocument:
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			textNode(sb, c)
		}
	}
}

/*
 * metrics
 */

// CountWords counts whitespace-separated words in text.
func CountWords(text string) int {
	count := 0
	inWord := false
	for _, r := range text {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			inWord = false
			continue
		}
		if !inWord {
			count++
			inWord = true
		}
	}
	return count
}

// ReadingTimeSeconds estimates reading time at 225 wpm, rounded up to whole
// seconds (0 when there is nothing to read).
func ReadingTimeSeconds(words int) int {
	if words <= 0 {
		return 0
	}
	const wpm = 225
	return int(math.Ceil(float64(words) / float64(wpm) * 60))
}
