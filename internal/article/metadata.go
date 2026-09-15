package article

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/PuerkitoBio/goquery"
)

// MetadataExtractor gathers metadata from a parsed page, falling through
// sources in priority order per field:
//
//	JSON-LD → Open Graph → Twitter cards → standard meta → semantic HTML.
//
// No field except the title is required; pages legitimately omit any of
// them, so every lookup is best-effort.
type MetadataExtractor struct{}

func NewMetadataExtractor() *MetadataExtractor {
	return &MetadataExtractor{}
}

// Extract pulls metadata out of an already-parsed document. finalURL is the
// URL after redirects; it is used as the canonical URL when the page does
// not declare one.
func (e *MetadataExtractor) Extract(doc *goquery.Document, finalURL string) Metadata {
	ld := collectJSONLD(doc)

	return Metadata{
		// rel=canonical beats og:url, which sites sometimes point at their
		// homepage; the redirect-resolved URL is the last resort.
		Title:        firstNonEmpty(e.headline(ld), metaContent(doc, "og:title", "property"), metaContent(doc, "twitter:title", "name"), docTitle(doc), semHeading(doc)),
		Description:  firstNonEmpty(e.description(ld), metaContent(doc, "og:description", "property"), metaContent(doc, "twitter:description", "name"), metaContent(doc, "description", "name")),
		Authors:      firstNonEmptyStrings(e.authors(ld), metaAuthor(doc), semAuthor(doc)),
		Publisher:    firstNonEmpty(e.publisher(ld), metaContent(doc, "og:site_name", "property"), metaContent(doc, "application-name", "name")),
		CanonicalURL: firstNonEmpty(linkHref(doc, "link[rel=canonical]"), metaContent(doc, "og:url", "property"), finalURL),
		PublishedAt:  firstNonEmptyTime(e.publishedAt(ld), metaTime(doc, "article:published_time", "property"), metaTime(doc, "date", "name"), semTime(doc)),
		ModifiedAt:   firstNonEmptyTime(e.modifiedAt(ld), metaTime(doc, "article:modified_time", "property")),
		Language:     firstNonEmpty(lang(doc), metaContent(doc, "og:locale", "property")),
		ImageURL:     firstNonEmpty(e.image(ld), metaContent(doc, "og:image", "property"), metaContent(doc, "twitter:image", "name")),
		Tags:         firstNonEmptyStrings(e.ldTags(ld), metaKeywords(doc)),
	}
}

/*
 * JSON-LD
 */

// ldEntity normalizes the shapes JSON-LD can take for one logical node:
// an object, an array of objects, or an array of contexts (the @graph form).
type ldEntity map[string]any

func collectJSONLD(doc *goquery.Document) []ldEntity {
	var out []ldEntity
	doc.Find("script[type='application/ld+json']").Each(func(_ int, s *goquery.Selection) {
		var raw any
		if err := json.Unmarshal([]byte(strings.TrimSpace(s.Text())), &raw); err != nil {
			return // malformed JSON-LD is common; other blocks may still parse
		}
		out = append(out, ldNodes(raw)...)
	})
	return out
}

func ldNodes(raw any) []ldEntity {
	switch v := raw.(type) {
	case []any:
		var out []ldEntity
		for _, item := range v {
			out = append(out, ldNodes(item)...)
		}
		return out
	case map[string]any:
		out := []ldEntity{v}
		if graph, ok := v["@graph"].([]any); ok {
			out = append(out, ldNodes(graph)...)
		}
		return out
	default:
		return nil
	}
}

// value returns the first string-valued key match, unwrapping arrays and
// {"@value": "..."} nodes that schema.org contexts produce.
func (e ldEntity) value(keys ...string) string {
	for _, k := range keys {
		v, ok := e[k]
		if !ok {
			continue
		}
		if s := ldString(v); s != "" {
			return s
		}
	}
	return ""
}

func ldString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case []any:
		for _, item := range t {
			if s := ldString(item); s != "" {
				return s
			}
		}
	case map[string]any:
		if val, ok := t["@value"]; ok {
			return ldString(val)
		}
		if name, ok := t["name"]; ok {
			return ldString(name)
		}
	}
	return ""
}

// timeValue parses a key whose value is an ISO-8601 date or DateObject.
func (e ldEntity) timeValue(keys ...string) *time.Time {
	for _, k := range keys {
		s := e.value(k)
		if s == "" {
			continue
		}
		if t, err := parseTime(s); err == nil {
			return t
		}
	}
	return nil
}

// hasType reports whether the entity's @type matches any of the wanted
// types (case-insensitive; @type may be a string or a list).
func (e ldEntity) hasType(want ...string) bool {
	v, ok := e["@type"]
	if !ok {
		return false
	}
	for _, t := range ldStrings(v) {
		for _, w := range want {
			if strings.EqualFold(t, w) {
				return true
			}
		}
	}
	return false
}

func ldStrings(v any) []string {
	switch t := v.(type) {
	case string:
		return []string{t}
	case []any:
		var out []string
		for _, item := range t {
			out = append(out, ldStrings(item)...)
		}
		return out
	default:
		return nil
	}
}

// typed finds entities whose @type is one of the given types.
func typed(entities []ldEntity, want ...string) []ldEntity {
	var out []ldEntity
	for _, e := range entities {
		if e.hasType(want...) {
			out = append(out, e)
		}
	}
	return out
}

// headline returns the headline of the first NewsArticle/Article/BlogPosting
// (or of any entity carrying one) as a plain string.
func (e *MetadataExtractor) headline(entities []ldEntity) string {
	for _, ent := range typed(entities, "Article", "NewsArticle", "BlogPosting", "ScholarlyArticle", "TechArticle", "WebPage") {
		if s := ent.value("headline", "name"); s != "" {
			return s
		}
	}
	for _, ent := range entities {
		if s := ent.value("headline"); s != "" {
			return s
		}
	}
	return ""
}

// description returns the description of the first article-like entity.
func (e *MetadataExtractor) description(entities []ldEntity) string {
	for _, ent := range typed(entities, "Article", "NewsArticle", "BlogPosting", "ScholarlyArticle", "TechArticle", "WebPage") {
		if s := ent.value("description"); s != "" {
			return s
		}
	}
	for _, ent := range entities {
		if s := ent.value("description"); s != "" {
			return s
		}
	}
	return ""
}

// publisher resolves the publishing site from article.publisher or
// WebSite.name rather than trusting any entity that happens to have a name.
func (e *MetadataExtractor) publisher(entities []ldEntity) string {
	// 1. publisher object on an article-typed entity wins.
	for _, ent := range typed(entities, "Article", "NewsArticle", "BlogPosting", "ScholarlyArticle", "TechArticle") {
		if v, ok := ent["publisher"]; ok {
			for _, node := range ldNodeList(v) {
				if name := node.value("name"); name != "" {
					return name
				}
			}
		}
	}
	// 2. The site's own name from a WebSite node. Article entities are
	// deliberately skipped here: their "name" is the article title.
	for _, ent := range typed(entities, "WebSite") {
		if s := ent.value("siteName", "name"); s != "" {
			return s
		}
	}
	return ""
}

// publishedAt / modifiedAt prefer dates on article-typed entities; other
// nodes (e.g. an Organization) often carry unrelated dates.
func (e *MetadataExtractor) publishedAt(entities []ldEntity) *time.Time {
	return ldDate(entities, "datePublished")
}

func (e *MetadataExtractor) modifiedAt(entities []ldEntity) *time.Time {
	return ldDate(entities, "dateModified")
}

func ldDate(entities []ldEntity, key string) *time.Time {
	for _, ent := range typed(entities, "Article", "NewsArticle", "BlogPosting", "ScholarlyArticle", "TechArticle") {
		if t := ent.timeValue(key); t != nil {
			return t
		}
	}
	for _, ent := range entities {
		if t := ent.timeValue(key); t != nil {
			return t
		}
	}
	return nil
}

// image returns the first resolvable-looking image reference.
func (e *MetadataExtractor) image(entities []ldEntity) string {
	for _, ent := range entities {
		if s := firstNonEmpty(ldString(ent["image"]), ent.value("thumbnailUrl")); s != "" {
			return s
		}
	}
	return ""
}

// authors returns author names from JSON-LD: author may be a single object,
// a Person/Organization with a name, or an array of those.
func (e *MetadataExtractor) authors(entities []ldEntity) []string {
	var names []string
	for _, ent := range entities {
		v, ok := ent["author"]
		if !ok {
			continue
		}
		for _, node := range ldNodeList(v) {
			if name := node.value("name"); name != "" {
				names = append(names, name)
			}
		}
	}
	return dedupeStrings(names)
}

func ldNodeList(v any) []ldEntity {
	switch t := v.(type) {
	case []any:
		var out []ldEntity
		for _, item := range t {
			out = append(out, ldNodes(item)...)
		}
		return out
	default:
		return ldNodes(v)
	}
}

func (e *MetadataExtractor) ldTags(entities []ldEntity) []string {
	var out []string
	for _, ent := range entities {
		out = append(out, ldStrings(ent["keywords"])...)
	}
	return dedupeStrings(splitKeywords(out))
}

/*
 * meta / link helpers
 */

// metaContent returns the content attribute of the first meta tag matching
// attr=eq (e.g. "og:title"="property").
func metaContent(doc *goquery.Document, eq, attr string) string {
	v, _ := doc.Find(fmt.Sprintf("meta[%s=%q]", attr, eq)).Attr("content")
	return strings.TrimSpace(v)
}

func metaAuthor(doc *goquery.Document) []string {
	var out []string
	for _, eq := range []string{"author", "parsely-author", "sailthru.author", "dc.creator", "dcterms.creator"} {
		if v := metaContent(doc, strings.TrimSpace(eq), "name"); v != "" {
			out = append(out, v)
		}
	}
	// article:author is a property and often a profile URL rather than a name.
	if v := metaContent(doc, "article:author", "property"); v != "" && !strings.HasPrefix(v, "http") {
		out = append(out, v)
	}
	return dedupeStrings(splitBydelims(out))
}

func metaTime(doc *goquery.Document, eq, attr string) *time.Time {
	v := metaContent(doc, eq, attr)
	if v == "" {
		return nil
	}
	t, err := parseTime(v)
	if err != nil {
		return nil
	}
	return t
}

func linkHref(doc *goquery.Document, sel string) string {
	v, _ := doc.Find(sel).Attr("href")
	return strings.TrimSpace(v)
}

func lang(doc *goquery.Document) string {
	v, _ := doc.Find("html").Attr("lang")
	// Keep just the primary subtag ("en-US" → "en"); the tag is stored
	// without the region in the DB.
	if i := strings.IndexByte(v, '-'); i > 0 {
		v = v[:i]
	}
	return strings.TrimSpace(v)
}

func metaKeywords(doc *goquery.Document) []string {
	v := metaContent(doc, "keywords", "name")
	if v == "" {
		return nil
	}
	return splitKeywords([]string{v})
}

func docTitle(doc *goquery.Document) string {
	return strings.TrimSpace(doc.Find("title").First().Text())
}

/*
 * semantic HTML fallbacks
 */

func semHeading(doc *goquery.Document) string {
	return strings.TrimSpace(doc.Find("h1").First().Text())
}

func semAuthor(doc *goquery.Document) []string {
	var names []string
	// Common rel/attribute conventions and schema.org microdata.
	doc.Find("[rel=author], [itemprop=author], .author, .byline, .post-author").Each(func(_ int, s *goquery.Selection) {
		name := strings.TrimSpace(s.Text())
		// Strip a leading "By " and trailing separators commonly found in bylines.
		name = strings.TrimSpace(strings.TrimPrefix(name, "By "))
		if name != "" && len(name) <= 100 {
			names = append(names, name)
		}
	})
	// <time> is excluded here; it never denotes an author.
	return dedupeStrings(names)
}

func semTime(doc *goquery.Document) *time.Time {
	var out *time.Time
	doc.Find("time[datetime]").Each(func(_ int, s *goquery.Selection) {
		if out != nil {
			return
		}
		v, ok := s.Attr("datetime")
		if !ok {
			return
		}
		if t, err := parseTime(v); err == nil {
			out = t
		}
	})
	return out
}

/*
 * shared small helpers
 */

// parseTime handles the ISO-8601 variants pages actually emit, including
// timezone-less values (treated as UTC).
func parseTime(v string) (*time.Time, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil, fmt.Errorf("empty time")
	}
	layouts := []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02T15:04:05",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04",
		"2006-01-02",
		time.RFC1123Z,
		time.RFC1123,
	}
	for _, l := range layouts {
		if t, err := time.Parse(l, v); err == nil {
			return &t, nil
		}
	}
	return nil, fmt.Errorf("unparseable time: %q", v)
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

// firstNonEmptyStrings returns the first list that is non-empty.
func firstNonEmptyStrings(lists ...[]string) []string {
	for _, l := range lists {
		if len(l) > 0 {
			return l
		}
	}
	return nil
}

func firstNonEmptyTime(times ...*time.Time) *time.Time {
	for _, t := range times {
		if t != nil {
			return t
		}
	}
	return nil
}

func dedupeStrings(in []string) []string {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, v := range in {
		v = strings.TrimSpace(v)
		if v == "" {
			continue
		}
		if _, dup := seen[v]; dup {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	return out
}

// splitBydelims splits "A and B", "A, B" style combined values on commas,
// semicolons and the word "and" — a common pattern in `meta name=author`.
func splitBydelims(vals []string) []string {
	var out []string
	for _, v := range vals {
		for _, part := range strings.FieldsFunc(v, func(r rune) bool {
			return r == ',' || r == ';' || r == '|' || r == '/'
		}) {
			part = strings.TrimSpace(part)
			// Trim a leading "by " too, e.g. "by John Doe".
			if len(part) >= 3 && strings.EqualFold(part[:3], "by ") {
				part = strings.TrimSpace(part[3:])
			}
			if part != "" {
				out = append(out, part)
			}
		}
	}
	return out
}

// splitKeywords splits keyword lists on commas and semicolons.
func splitKeywords(vals []string) []string {
	var out []string
	for _, v := range vals {
		for _, part := range strings.FieldsFunc(v, func(r rune) bool {
			return r == ',' || r == ';'
		}) {
			if part = strings.TrimSpace(part); part != "" {
				out = append(out, part)
			}
		}
	}
	return out
}
