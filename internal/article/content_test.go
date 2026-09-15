package article

import (
	"strings"
	"testing"

	"github.com/PuerkitoBio/goquery"
)

func mustDoc(t *testing.T, page string) *goquery.Document {
	t.Helper()
	doc, err := goquery.NewDocumentFromReader(strings.NewReader(page))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	return doc
}

func TestFindArticleRoot_PrefersBodyOverTeasers(t *testing.T) {
	// Two teaser articles in a related-posts rail plus one real body.
	page := `<html><body>
		<nav><article><p>` + strings.Repeat("Teaser one ", 30) + `</p></article></nav>
		<aside><article><p>` + strings.Repeat("Teaser two ", 30) + `</p></article></aside>
		<main><article id="main-post">
			<h1>Real Post</h1>
			<p>` + strings.Repeat("Real content paragraph. ", 40) + `</p>
			<p>` + strings.Repeat("Another paragraph of the actual article. ", 40) + `</p>
			<h2>Section</h2>
			<p>` + strings.Repeat("Yet more real article prose sits here. ", 40) + `</p>
		</article></main>
	</body></html>`

	root := newContentExtractor().FindArticleRoot(mustDoc(t, page))
	if root.Length() == 0 {
		t.Fatal("no root found")
	}
	if id, _ := root.Attr("id"); id != "main-post" {
		html, _ := root.Html()
		t.Errorf("root id = %q, want main-post; root html: %.120s", id, html)
	}
}

func TestFindArticleRoot_ClassHint(t *testing.T) {
	page := `<html><body>
		<div class="page-wrapper">
			<div class="entry-content">
				<p>` + strings.Repeat("Entry content body. ", 60) + `</p>
			</div>
		</div>
	</body></html>`

	root := newContentExtractor().FindArticleRoot(mustDoc(t, page))
	if cls, _ := root.Attr("class"); cls != "entry-content" {
		t.Errorf("root class = %q, want entry-content", cls)
	}
}

func TestClean_RemovesNoise(t *testing.T) {
	page := `<article>
		<p>` + strings.Repeat("Keep this prose. ", 20) + `</p>
		<script>alert(1)</script>
		<style>p{}</style>
		<div class="social-share">Share on X</div>
		<div class="newsletter-signup">Subscribe!</div>
		<div id="comments">Great post!</div>
		<form><input name="email"></form>
	</article>`

	content := newContentExtractor()
	root := content.FindArticleRoot(mustDoc(t, page))
	content.Clean(root)
	html, _ := root.Html()

	for _, bad := range []string{"alert(1)", "Share on X", "Subscribe!", "Great post!", "<input"} {
		if strings.Contains(html, bad) {
			t.Errorf("html still contains noise %q", bad)
		}
	}
	if !strings.Contains(html, "Keep this prose.") {
		t.Error("html lost the article prose")
	}
}

func TestNormalize_WhitelistAndParagraphing(t *testing.T) {
	page := `<html><body><main>
		<p>Intro paragraph.</p>
		<div class="wp-block"><h2>Heading kept</h2><span>span text unwrapped</span></div>
		<ul><li>One</li><li>Two</li></ul>
		<blockquote><p>Quoted.</p></blockquote>
		<pre><code class="language-go">fmt.Println("hi")</code></pre>
		<figure><img src="/pic.png" alt="A picture"><figcaption>Caption</figcaption></figure>
		<a href="/rel">Relative link</a>
		<a href="javascript:alert(1)">Bad link</a>
	</main></body></html>`

	content := newContentExtractor()
	root := content.FindArticleRoot(mustDoc(t, page))
	content.Clean(root)
	out := content.Normalize(root, "https://example.com/post/")

	for _, want := range []string{
		"<p>Intro paragraph.</p>",
		"<h2>Heading kept</h2>",
		"span text unwrapped",
		"<ul><li>One</li><li>Two</li></ul>",
		"<blockquote><p>Quoted.</p></blockquote>",
		`<pre><code class="language-go">`,
		`src="https://example.com/pic.png"`,
		`href="https://example.com/rel"`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("normalized html missing %q\ngot: %s", want, out)
		}
	}
	for _, bad := range []string{"javascript:", "<span>", "<main", " class=\"wp-block\""} {
		if strings.Contains(out, bad) {
			t.Errorf("normalized html contains forbidden %q\ngot: %s", bad, out)
		}
	}
}

func TestNormalize_DivWithDirectTextBecomesParagraph(t *testing.T) {
	page := `<html><body><article>
		<div>Solo text in a styled div.</div>
		<p>` + strings.Repeat("Filler so the root has body text. ", 20) + `</p>
	</article></body></html>`

	content := newContentExtractor()
	root := content.FindArticleRoot(mustDoc(t, page))
	content.Clean(root)
	out := content.Normalize(root, "https://example.com/")

	if !strings.Contains(out, "<p>Solo text in a styled div.</p>") {
		t.Errorf("div text not wrapped in <p>, got: %s", out)
	}
}

func TestTextAndMetrics(t *testing.T) {
	page := `<html><body><article>
		<p>First paragraph here.</p>
		<p>Second one, with more words in it.</p>
		<h2>Section</h2>
		<p>Third.</p>
	</article></body></html>`

	content := newContentExtractor()
	root := content.FindArticleRoot(mustDoc(t, page))
	text := content.Text(root)

	if !strings.Contains(text, "First paragraph here.") || !strings.Contains(text, "Third.") {
		t.Errorf("text lost content: %q", text)
	}
	if strings.Contains(text, "<") {
		t.Errorf("text contains markup: %q", text)
	}

	words := CountWords(text)
	if words != 12 { // 3 + 7 + heading + 1
		t.Errorf("CountWords = %d, want 12", words)
	}
	if rt := ReadingTimeSeconds(words); rt <= 0 || rt > 60 {
		t.Errorf("ReadingTimeSeconds = %d, want a few seconds", rt)
	}
	if rt := ReadingTimeSeconds(0); rt != 0 {
		t.Errorf("ReadingTimeSeconds(0) = %d, want 0", rt)
	}
}
