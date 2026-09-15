package library

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"slate/internal/article"
)

// ErrNotFound is returned when no article with the given ID or URL exists.
var ErrNotFound = errors.New("article not found")

// Article is the library's complete record of one saved article.
type Article struct {
	ID                 string
	URL                string
	CanonicalURL       string
	Title              string
	Description        string
	Publisher          string
	Authors            []string
	Tags               []string
	PublishedAt        *time.Time
	ModifiedAt         *time.Time
	ContentHTML        string
	ContentText        string
	WordCount          int
	ReadingTimeSeconds int
	Status             string
	Language           string
	ExtractionMethod   string
	ExtractionError    string
	CreatedAt          time.Time
	UpdatedAt          time.Time
	FetchedAt          time.Time
}

// Repository persists articles (and their authors/tags/publisher) in SQLite.
type Repository struct {
	db *sql.DB
}

func NewRepository(db *sql.DB) *Repository {
	return &Repository{db: db}
}

// ExistsByURL reports whether an article with this URL or canonical URL is
// already saved, returning its ID. ErrNotFound maps to (false, "").
func (r *Repository) ExistsByURL(ctx context.Context, rawURL, canonicalURL string) (bool, string, error) {
	query := `SELECT id FROM articles WHERE url = ? OR canonical_url = ? LIMIT 1`
	var id string
	err := r.db.QueryRowContext(ctx, query, rawURL, canonicalURL).Scan(&id)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return false, "", nil
	case err != nil:
		return false, "", fmt.Errorf("check article exists: %w", err)
	}
	return true, id, nil
}

// Save inserts an article and links its publisher, authors and tags inside
// a single transaction; reference rows are upserted idempotently.
func (r *Repository) Save(ctx context.Context, a *Article) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback() // no-op after Commit

	var publisherID any // NULL when the article has no publisher
	if a.Publisher != "" {
		id, err := upsertPublisher(ctx, tx, a.Publisher)
		if err != nil {
			return err
		}
		publisherID = id
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO articles (
			id, url, canonical_url, title, description, publisher_id,
			published_at, modified_at, content_html, content_text,
			word_count, reading_time_seconds, status, language,
			extraction_method, created_at, updated_at, fetched_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		a.ID, a.URL, nullString(a.CanonicalURL), a.Title, nullString(a.Description), publisherID,
		nullTime(a.PublishedAt), nullTime(a.ModifiedAt), a.ContentHTML, a.ContentText,
		a.WordCount, a.ReadingTimeSeconds, a.Status, nullString(a.Language),
		nullString(a.ExtractionMethod), formatTime(a.CreatedAt), formatTime(a.UpdatedAt), formatTime(a.FetchedAt),
	)
	if err != nil {
		return fmt.Errorf("insert article: %w", err)
	}

	for i, name := range a.Authors {
		authorID, err := upsertAuthor(ctx, tx, name)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO article_authors (article_id, author_id, author_order)
			VALUES (?, ?, ?)
			ON CONFLICT (article_id, author_id) DO NOTHING`,
			a.ID, authorID, i)
		if err != nil {
			return fmt.Errorf("link author %q: %w", name, err)
		}
	}

	for _, name := range a.Tags {
		tagID, err := upsertTag(ctx, tx, name)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO article_tags (article_id, tag_id)
			VALUES (?, ?)
			ON CONFLICT (article_id, tag_id) DO NOTHING`,
			a.ID, tagID)
		if err != nil {
			return fmt.Errorf("link tag %q: %w", name, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}
	return nil
}

// List returns all articles, newest first. Rows are lightweight: it is the
// library listing, not the reader view.
func (r *Repository) List(ctx context.Context) ([]*Article, error) {
	rows, err := r.db.QueryContext(ctx, articleSelectQuery+` ORDER BY articles.created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("list articles: %w", err)
	}
	defer rows.Close()

	var out []*Article
	for rows.Next() {
		a, err := scanArticle(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// Get retrieves one article with its author and tag names.
func (r *Repository) Get(ctx context.Context, id string) (*Article, error) {
	row := r.db.QueryRowContext(ctx, articleSelectQuery+` WHERE articles.id = ?`, id)

	a, err := scanArticle(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get article: %w", err)
	}

	a.Authors, err = r.relatedNames(ctx, `
		SELECT authors.name FROM article_authors
		JOIN authors ON authors.id = article_authors.author_id
		WHERE article_authors.article_id = ?
		ORDER BY article_authors.author_order`, id)
	if err != nil {
		return nil, err
	}
	a.Tags, err = r.relatedNames(ctx, `
		SELECT tags.name FROM article_tags
		JOIN tags ON tags.id = article_tags.tag_id
		WHERE article_tags.article_id = ?
		ORDER BY tags.name`, id)
	if err != nil {
		return nil, err
	}
	return a, nil
}

func (r *Repository) relatedNames(ctx context.Context, query, id string) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, query, id)
	if err != nil {
		return nil, fmt.Errorf("query related names: %w", err)
	}
	defer rows.Close()

	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("scan related name: %w", err)
		}
		names = append(names, name)
	}
	return names, rows.Err()
}

// articleSelectQuery is the shared projection for Get/List. Columns are
// qualified because the publishers join introduces duplicate names (id, name).
const articleSelectQuery = `SELECT
	articles.id, articles.url, articles.canonical_url, articles.title,
	articles.description, articles.published_at, articles.modified_at,
	articles.content_html, articles.content_text, articles.word_count,
	articles.reading_time_seconds, articles.status, articles.language,
	articles.extraction_method, articles.extraction_error,
	articles.created_at, articles.updated_at, articles.fetched_at,
	COALESCE(publishers.name, '')
FROM articles
LEFT JOIN publishers ON publishers.id = articles.publisher_id`

type rowScanner interface{ Scan(dest ...any) error }

func scanArticle(row rowScanner) (*Article, error) {
	var a Article
	var canonical, description, language, extractionMethod, extractionError sql.NullString
	var publisher sql.NullString
	var publishedAt, modifiedAt nullTextTime
	var createdAt, updatedAt, fetchedAt nullTextTime
	err := row.Scan(
		&a.ID, &a.URL, &canonical, &a.Title, &description,
		&publishedAt, &modifiedAt,
		&a.ContentHTML, &a.ContentText, &a.WordCount, &a.ReadingTimeSeconds,
		&a.Status, &language, &extractionMethod, &extractionError,
		&createdAt, &updatedAt, &fetchedAt, &publisher,
	)
	if err != nil {
		return nil, err
	}
	a.CanonicalURL = canonical.String
	a.Description = description.String
	a.Language = language.String
	a.ExtractionMethod = extractionMethod.String
	a.ExtractionError = extractionError.String
	a.Publisher = publisher.String
	a.PublishedAt = publishedAt.t
	a.ModifiedAt = modifiedAt.t
	a.CreatedAt = createdAt.valueOr(time.Now())
	a.UpdatedAt = updatedAt.valueOr(time.Now())
	a.FetchedAt = fetchedAt.valueOr(time.Now())
	return &a, nil
}

// nullTextTime scans a nullable RFC3339 TEXT timestamp. The sqlite driver
// hands TEXT columns back as strings, so *time.Time targets cannot scan
// directly.
type nullTextTime struct {
	t *time.Time
}

func (n *nullTextTime) Scan(src any) error {
	switch v := src.(type) {
	case nil:
		n.t = nil
	case string:
		t, err := time.Parse(time.RFC3339Nano, v)
		if err != nil {
			return fmt.Errorf("parse timestamp %q: %w", v, err)
		}
		n.t = &t
	case time.Time:
		n.t = &v
	case []byte:
		t, err := time.Parse(time.RFC3339Nano, string(v))
		if err != nil {
			return fmt.Errorf("parse timestamp %q: %w", v, err)
		}
		n.t = &t
	default:
		return fmt.Errorf("unsupported timestamp type %T", src)
	}
	return nil
}

func (n *nullTextTime) valueOr(fallback time.Time) time.Time {
	if n.t == nil {
		return fallback
	}
	return *n.t
}

/*
 * reference-table upserts
 */

const nameTooLong = 200

func upsertPublisher(ctx context.Context, tx *sql.Tx, name string) (string, error) {
	if len(name) > nameTooLong {
		name = name[:nameTooLong]
	}
	id := newID()
	_, err := tx.ExecContext(ctx, `
		INSERT INTO publishers (id, name, normalized_name, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (normalized_name) DO NOTHING`, id, name, normalizeName(name), time.Now(), time.Now())
	if err != nil {
		return "", fmt.Errorf("upsert publisher %q: %w", name, err)
	}
	var outID string
	err = tx.QueryRowContext(ctx,
		`SELECT id FROM publishers WHERE normalized_name = ?`, normalizeName(name)).Scan(&outID)
	return outID, err
}

func upsertAuthor(ctx context.Context, tx *sql.Tx, name string) (string, error) {
	if len(name) > nameTooLong {
		name = name[:nameTooLong]
	}
	_, err := tx.ExecContext(ctx, `
		INSERT INTO authors (id, name, normalized_name)
		VALUES (?, ?, ?)
		ON CONFLICT (normalized_name) DO NOTHING`, newID(), name, normalizeName(name))
	if err != nil {
		return "", fmt.Errorf("upsert author %q: %w", name, err)
	}
	var outID string
	err = tx.QueryRowContext(ctx,
		`SELECT id FROM authors WHERE normalized_name = ?`, normalizeName(name)).Scan(&outID)
	return outID, err
}

func upsertTag(ctx context.Context, tx *sql.Tx, name string) (string, error) {
	if len(name) > nameTooLong {
		name = name[:nameTooLong]
	}
	_, err := tx.ExecContext(ctx, `
		INSERT INTO tags (id, name, normalized_name)
		VALUES (?, ?, ?)
		ON CONFLICT (normalized_name) DO NOTHING`, newID(), name, normalizeName(name))
	if err != nil {
		return "", fmt.Errorf("upsert tag %q: %w", name, err)
	}
	var outID string
	err = tx.QueryRowContext(ctx,
		`SELECT id FROM tags WHERE normalized_name = ?`, normalizeName(name)).Scan(&outID)
	return outID, err
}

// normalizeName is the case-folded, whitespace-collapsed key used for
// deduplication ("Ada  Lovelace" and "ada lovelace" are one author).
func normalizeName(name string) string {
	return strings.ToLower(strings.Join(strings.Fields(name), " "))
}

func nullString(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func nullTime(t *time.Time) any {
	if t == nil {
		return nil
	}
	return formatTime(*t)
}

// formatTime renders a timestamp as RFC3339 TEXT with a fixed-width
// microsecond fraction, so every timestamp column is stored uniformly and
// lexicographic ORDER BY matches chronological order (the driver's own
// time.Time encoding is not RFC3339 and would not round-trip through our
// scanner; second-truncated RFC3339 makes same-second rows unordered).
func formatTime(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000000Z07:00")
}

// ArticleFromExtracted maps an extraction result onto the persistence model.
// ID and timestamps are assigned here; status starts as "unread".
func ArticleFromExtracted(ext *article.ExtractedArticle) *Article {
	now := time.Now()
	return &Article{
		ID:                 newID(),
		URL:                ext.SourceURL,
		CanonicalURL:       ext.CanonicalURL,
		Title:              ext.Metadata.Title,
		Description:        ext.Metadata.Description,
		Publisher:          ext.Metadata.Publisher,
		Authors:            ext.Metadata.Authors,
		Tags:               ext.Metadata.Tags,
		PublishedAt:        ext.Metadata.PublishedAt,
		ModifiedAt:         ext.Metadata.ModifiedAt,
		ContentHTML:        ext.ContentHTML,
		ContentText:        ext.ContentText,
		WordCount:          article.CountWords(ext.ContentText),
		ReadingTimeSeconds: article.ReadingTimeSeconds(article.CountWords(ext.ContentText)),
		Status:             "unread",
		Language:           ext.Metadata.Language,
		ExtractionMethod:   ext.ExtractionMethod,
		CreatedAt:          now,
		UpdatedAt:          now,
		FetchedAt:          now,
	}
}
