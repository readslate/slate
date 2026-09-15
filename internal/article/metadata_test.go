package article

import (
	"strings"
	"testing"
	"time"

	"github.com/PuerkitoBio/goquery"
)

var fullPage = `<!DOCTYPE html>
<html lang="en-US">
<head>
  <title>Old title element</title>
  <link rel="canonical" href="https://example.com/canonical-post">
  <meta property="og:title" content="OG Title">
  <meta property="og:description" content="OG description">
  <meta property="og:site_name" content="Example Site">
  <meta property="og:image" content="/og-image.png">
  <meta property="article:published_time" content="2026-09-14T10:00:00Z">
  <meta name="author" content="Meta Author">
  <meta name="description" content="Meta description">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {"@type": "WebSite", "name": "Site Root"},
      {"@type": "BlogPosting",
       "headline": "Understanding Raft",
       "description": "A guided tour of Raft.",
       "datePublished": "2026-01-02T03:04:05Z",
       "author": [{"@type": "Person", "name": "John Doe"},
                  {"@type": "Person", "name": "Jane Roe"}],
       "publisher": {"@type": "Organization", "name": "Example Media"},
       "image": "https://example.com/cover.jpg"}
    ]
  }
  </script>
</head>
<body>
  <nav><a href="/">Home</a> <a href="/about">About</a></nav>
  <article>
    <h1>Understanding Raft</h1>
    <p>` + strings.Repeat("Consensus is the problem of getting a cluster of machines to agree on a value. ", 12) + `</p>
    <p>` + strings.Repeat("The algorithm was designed to be understandable, above all else. ", 12) + `</p>
    <h2>Leader election</h2>
    <p>` + strings.Repeat("A node stays a candidate until it hears from a majority of the cluster. ", 12) + `</p>
  </article>
  <aside>Related posts</aside>
</body>
</html>`

func docFromHTML(t *testing.T, page string) *goquery.Document {
	t.Helper()
	doc, err := goquery.NewDocumentFromReader(strings.NewReader(page))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	return doc
}

func TestMetadataExtract_JSONLDWins(t *testing.T) {
	doc := docFromHTML(t, fullPage)
	m := NewMetadataExtractor().Extract(doc, "https://example.com/final")

	if m.Title != "Understanding Raft" {
		t.Errorf("Title = %q, want JSON-LD headline", m.Title)
	}
	if m.Description != "A guided tour of Raft." {
		t.Errorf("Description = %q", m.Description)
	}
	if len(m.Authors) != 2 || m.Authors[0] != "John Doe" || m.Authors[1] != "Jane Roe" {
		t.Errorf("Authors = %v, want JSON-LD authors", m.Authors)
	}
	if m.Publisher != "Example Media" {
		t.Errorf("Publisher = %q, want Example Media", m.Publisher)
	}
	if m.CanonicalURL != "https://example.com/canonical-post" {
		t.Errorf("CanonicalURL = %q, want rel=canonical", m.CanonicalURL)
	}
	if m.PublishedAt == nil || m.PublishedAt.UTC() != time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC) {
		t.Errorf("PublishedAt = %v, want JSON-LD datePublished", m.PublishedAt)
	}
	if m.Language != "en" {
		t.Errorf("Language = %q, want primary subtag %q", m.Language, "en")
	}
	if m.ImageURL != "https://example.com/cover.jpg" {
		t.Errorf("ImageURL = %q", m.ImageURL)
	}
}

func TestMetadataExtract_OGFallback(t *testing.T) {
	page := `<html><head><title>Fallback</title>
		<meta property="og:title" content="OG Title">
		<meta property="og:description" content="OG Desc">
		<meta property="article:published_time" content="2026-09-14T10:00:00Z">
		</head><body></body></html>`
	m := NewMetadataExtractor().Extract(docFromHTML(t, page), "https://x.test/a")

	if m.Title != "OG Title" {
		t.Errorf("Title = %q, want og:title", m.Title)
	}
	if m.Description != "OG Desc" {
		t.Errorf("Description = %q, want og:description", m.Description)
	}
	if m.PublishedAt == nil || m.PublishedAt.UTC().Hour() != 10 {
		t.Errorf("PublishedAt = %v, want article:published_time", m.PublishedAt)
	}
}

func TestMetadataExtract_SemanticFallbackAndOptionals(t *testing.T) {
	// No meta tags at all: title from <h1>, date from <time>, no author.
	page := `<html><body><article><h1>Plain Post</h1>
		<time datetime="2026-03-04">March 4</time>
		<p>` + strings.Repeat("Body text without any structured metadata. ", 10) + `</p>
		</article></body></html>`
	m := NewMetadataExtractor().Extract(docFromHTML(t, page), "https://x.test/plain")

	if m.Title != "Plain Post" {
		t.Errorf("Title = %q, want h1", m.Title)
	}
	if m.PublishedAt == nil || m.PublishedAt.Month() != time.March {
		t.Errorf("PublishedAt = %v, want time[datetime]", m.PublishedAt)
	}
	if len(m.Authors) != 0 {
		t.Errorf("Authors = %v, want none (authorless blogs are valid)", m.Authors)
	}
	if m.Publisher != "" {
		t.Errorf("Publisher = %q, want empty", m.Publisher)
	}
}

func TestParseTime_Variants(t *testing.T) {
	cases := map[string]bool{
		"2026-09-14T10:00:00Z":          true,
		"2026-09-14T10:00:00+02:00":     true,
		"2026-09-14T10:00:00":           true,
		"2026-09-14":                    true,
		"Mon, 14 Sep 2026 10:00:00 GMT": true,
		"not a date":                    false,
		"":                              false,
	}
	for in, wantOK := range cases {
		if _, err := parseTime(in); (err == nil) != wantOK {
			t.Errorf("parseTime(%q) err = %v, wantOK = %v", in, err, wantOK)
		}
	}
}
