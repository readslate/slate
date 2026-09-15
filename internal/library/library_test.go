package library

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"slate/internal/article"
	"slate/internal/database"
)

func testDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := database.InitializeSchema(db); err != nil {
		t.Fatalf("init schema: %v", err)
	}
	return db
}

// stubExtractor returns a fixed result without touching the network.
type stubExtractor struct {
	result *article.ExtractedArticle
	err    error
}

func (s *stubExtractor) Extract(ctx context.Context, rawURL string) (*article.ExtractedArticle, error) {
	if s.err != nil {
		return nil, s.err
	}
	res := *s.result
	res.SourceURL = rawURL
	if res.CanonicalURL == "" {
		res.CanonicalURL = rawURL
	}
	return &res, nil
}

func stubResult() *article.ExtractedArticle {
	published := time.Date(2026, 9, 1, 8, 0, 0, 0, time.UTC)
	return &article.ExtractedArticle{
		ExtractionMethod: "default",
		Metadata: article.Metadata{
			Title:       "Understanding Raft",
			Description: "A guided tour.",
			Authors:     []string{"John Doe", "Jane Roe"},
			Publisher:   "Example Media",
			Tags:        []string{"distributed-systems", "Go"},
			PublishedAt: &published,
			Language:    "en",
		},
		ContentHTML: "<p>Consensus explained.</p>",
		ContentText: "Consensus explained.",
	}
}

func TestService_SaveArticle_EndToEnd(t *testing.T) {
	ctx := context.Background()
	repo := NewRepository(testDB(t))
	svc := NewService(&stubExtractor{result: stubResult()}, repo)

	saved, err := svc.SaveArticle(ctx, "https://example.com/raft")
	if err != nil {
		t.Fatalf("SaveArticle: %v", err)
	}
	if saved.ID == "" || saved.Status != "unread" {
		t.Errorf("saved = %+v", saved)
	}
	if saved.WordCount != 2 || saved.ReadingTimeSeconds <= 0 {
		t.Errorf("metrics: words=%d rt=%d", saved.WordCount, saved.ReadingTimeSeconds)
	}

	got, err := svc.GetArticle(ctx, saved.ID)
	if err != nil {
		t.Fatalf("GetArticle: %v", err)
	}
	if got.Title != "Understanding Raft" || got.Publisher != "Example Media" {
		t.Errorf("got = %+v", got)
	}
	if len(got.Authors) != 2 || got.Authors[0] != "John Doe" {
		t.Errorf("Authors = %v", got.Authors)
	}
	if len(got.Tags) != 2 {
		t.Errorf("Tags = %v", got.Tags)
	}
	if got.PublishedAt == nil || got.PublishedAt.Year() != 2026 {
		t.Errorf("PublishedAt = %v", got.PublishedAt)
	}
}

func TestService_SaveArticle_DedupesByURL(t *testing.T) {
	ctx := context.Background()
	repo := NewRepository(testDB(t))
	svc := NewService(&stubExtractor{result: stubResult()}, repo)

	if _, err := svc.SaveArticle(ctx, "https://example.com/raft"); err != nil {
		t.Fatalf("first save: %v", err)
	}
	_, err := svc.SaveArticle(ctx, "https://example.com/raft")
	if !errors.Is(err, ErrDuplicate) {
		t.Fatalf("second save err = %v, want ErrDuplicate", err)
	}
}

func TestService_SaveArticle_DedupesByCanonical(t *testing.T) {
	ctx := context.Background()
	repo := NewRepository(testDB(t))
	// Extraction resolves a redirect/canonical to a URL already saved.
	res := stubResult()
	res.CanonicalURL = "https://example.com/raft"
	svc := NewService(&stubExtractor{result: res}, repo)

	if _, err := svc.SaveArticle(ctx, "https://example.com/amp/raft"); err != nil {
		t.Fatalf("first save: %v", err)
	}
	_, err := svc.SaveArticle(ctx, "https://other.example.org/raft-amp")
	if !errors.Is(err, ErrDuplicate) {
		t.Fatalf("second save err = %v, want ErrDuplicate", err)
	}
}

func TestService_SaveArticle_RejectsBadInput(t *testing.T) {
	ctx := context.Background()
	svc := NewService(&stubExtractor{result: stubResult()}, NewRepository(testDB(t)))

	if _, err := svc.SaveArticle(ctx, ""); err == nil {
		t.Error("empty URL should fail")
	}
	if _, err := svc.SaveArticle(ctx, "ftp://example.com/x"); err == nil {
		t.Error("non-http scheme should fail")
	}
}

func TestRepository_SaveMinimalArticle(t *testing.T) {
	// A personal blog: no author, publisher, tags or dates. Must still save.
	ctx := context.Background()
	repo := NewRepository(testDB(t))
	svc := NewService(&stubExtractor{result: &article.ExtractedArticle{
		ExtractionMethod: "default",
		Metadata:         article.Metadata{Title: "Solo Post"},
		ContentHTML:      "<p>Just text.</p>",
		ContentText:      "Just text.",
	}}, repo)

	saved, err := svc.SaveArticle(ctx, "https://blog.personal.dev/hello")
	if err != nil {
		t.Fatalf("SaveArticle: %v", err)
	}
	got, err := svc.GetArticle(ctx, saved.ID)
	if err != nil {
		t.Fatalf("GetArticle: %v", err)
	}
	if got.Title != "Solo Post" || got.Publisher != "" || len(got.Authors) != 0 {
		t.Errorf("got = %+v", got)
	}
}

func TestRepository_List_NewestFirst(t *testing.T) {
	ctx := context.Background()
	repo := NewRepository(testDB(t))
	svc := NewService(&stubExtractor{result: stubResult()}, repo)

	for _, u := range []string{"https://example.com/one", "https://example.com/two", "https://example.com/three"} {
		if _, err := svc.SaveArticle(ctx, u); err != nil {
			t.Fatalf("save %s: %v", u, err)
		}
		time.Sleep(2 * time.Millisecond) // distinct created_at ordering
	}
	items, err := svc.ListArticles(ctx)
	if err != nil {
		t.Fatalf("ListArticles: %v", err)
	}
	if len(items) != 3 {
		t.Fatalf("len(items) = %d, want 3", len(items))
	}
	if items[0].Title != "Understanding Raft" || !strings.Contains(items[2].URL, "one") {
		t.Errorf("order wrong: first=%s lastURL=%s", items[0].Title, items[2].URL)
	}
}

// Regression: the library listing must carry author names like the reader
// view does — bylines were previously missing from List rows.
func TestRepository_List_HydratesAuthorsAndTags(t *testing.T) {
	ctx := context.Background()
	repo := NewRepository(testDB(t))
	svc := NewService(&stubExtractor{result: stubResult()}, repo)

	saved, err := svc.SaveArticle(ctx, "https://example.com/byline")
	if err != nil {
		t.Fatalf("SaveArticle: %v", err)
	}

	items, err := svc.ListArticles(ctx)
	if err != nil {
		t.Fatalf("ListArticles: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("len(items) = %d, want 1", len(items))
	}
	item := items[0]
	if item.ID != saved.ID {
		t.Fatalf("item.ID = %s, want %s", item.ID, saved.ID)
	}
	if len(item.Authors) != 2 || item.Authors[0] != "John Doe" || item.Authors[1] != "Jane Roe" {
		t.Errorf("Authors = %v, want [John Doe Jane Roe] in saved order", item.Authors)
	}
	if len(item.Tags) != 2 {
		t.Errorf("Tags = %v, want 2", item.Tags)
	}
	if item.Publisher != "Example Media" {
		t.Errorf("Publisher = %q", item.Publisher)
	}
}
