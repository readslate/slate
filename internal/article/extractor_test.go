package article

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

func TestDefaultExtractor_Extract_EndToEnd(t *testing.T) {
	page := `<!DOCTYPE html>
	<html lang="en">
	<head>
		<title>Blog — Post</title>
		<link rel="canonical" href="https://blog.test/posts/raft">
		<meta property="og:title" content="Understanding Raft">
		<meta property="og:description" content="Consensus made simple.">
		<meta property="og:site_name" content="Blog">
		<meta property="article:published_time" content="2026-09-14T10:00:00Z">
		<meta name="author" content="John Doe">
	</head>
	<body>
		<nav><a href="/">Home</a><a href="/archive">Archive</a></nav>
		<article>
			<h1>Understanding Raft</h1>
			<p>` + strings.Repeat("Raft elects a leader before replicating log entries. ", 30) + `</p>
			<p>` + strings.Repeat("Followers apply committed entries in order and respond to the leader. ", 30) + `</p>
			<h2>Election</h2>
			<p>` + strings.Repeat("A candidate wins by collecting votes from a majority of nodes. ", 30) + `</p>
			<div class="share-widget">Tweet this</div>
			<script>trackPageView();</script>
		</article>
		<footer>Sitemap · Contact</footer>
	</body>
	</html>`

	var gotUA string
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		w.Write([]byte(page))
	})

	ext := NewDefaultExtractor()
	res, err := ext.Extract(context.Background(), srv.URL+"/posts/raft")
	if err != nil {
		t.Fatalf("Extract: %v", err)
	}

	if res.Metadata.Title != "Understanding Raft" {
		t.Errorf("Title = %q", res.Metadata.Title)
	}
	if len(res.Metadata.Authors) != 1 || res.Metadata.Authors[0] != "John Doe" {
		t.Errorf("Authors = %v", res.Metadata.Authors)
	}
	if res.Metadata.PublishedAt == nil {
		t.Error("PublishedAt is nil, want article:published_time")
	}
	if res.Metadata.Language != "en" {
		t.Errorf("Language = %q", res.Metadata.Language)
	}
	if res.CanonicalURL != "https://blog.test/posts/raft" {
		t.Errorf("CanonicalURL = %q", res.CanonicalURL)
	}
	if res.SourceURL != srv.URL+"/posts/raft" {
		t.Errorf("SourceURL = %q", res.SourceURL)
	}
	if res.ExtractionMethod != "default" {
		t.Errorf("ExtractionMethod = %q", res.ExtractionMethod)
	}

	// Content: prose kept, chrome and noise gone.
	if !strings.Contains(res.ContentHTML, "Raft elects a leader") {
		t.Error("ContentHTML lost prose")
	}
	for _, bad := range []string{"Tweet this", "trackPageView", "Sitemap", "<script"} {
		if strings.Contains(res.ContentHTML, bad) {
			t.Errorf("ContentHTML contains noise %q", bad)
		}
	}
	if strings.Contains(res.ContentHTML, "<h1>Blog") {
		t.Error("site chrome leaked into content")
	}
	// Word count / reading time are derived at save time in the library
	// layer; here we just require a substantial text body.
	if CountWords(res.ContentText) < 100 {
		t.Errorf("ContentText too short: %d words", CountWords(res.ContentText))
	}
	if gotUA == "" {
		t.Error("request had no User-Agent")
	}
}

func TestDefaultExtractor_SPAWithoutContent(t *testing.T) {
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`<html><head><title>App</title></head><body><div id="root"></div></body></html>`))
	})
	_, err := NewDefaultExtractor().Extract(context.Background(), srv.URL)
	if err != ErrNoContent {
		t.Fatalf("err = %v, want ErrNoContent", err)
	}
}

func TestDefaultExtractor_RejectsBadURLBeforeFetching(t *testing.T) {
	hit := false
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) { hit = true })
	_ = srv // server must NOT be reached for an invalid URL
	if _, err := NewDefaultExtractor().Extract(context.Background(), "ftp://example.com"); err == nil {
		t.Fatal("expected scheme error")
	}
	if hit {
		t.Error("fetcher was hit for an invalid URL")
	}
}
