package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"slate/internal/article"
	"slate/internal/database"
	"slate/internal/library"
)

// App struct
type App struct {
	ctx     context.Context
	db      *sql.DB
	library *library.Service
}

// NewApp creates a new App application struct
func NewApp() (*App, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}

	appDir := filepath.Join(configDir, "slate")
	if err := os.MkdirAll(appDir, 0700); err != nil {
		return nil, fmt.Errorf("create app dir: %w", err)
	}

	db, err := database.Open(filepath.Join(appDir, "slate.db"))
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}

	err = database.InitializeSchema(db)
	if err != nil {
		return nil, fmt.Errorf("initialize schema: %w", err)
	}

	repo := library.NewRepository(db)
	extractor := article.NewDefaultExtractor()

	return &App{
		db:      db,
		library: library.NewService(extractor, repo),
	}, nil
}

// ServiceStartup stores the application context used by the library calls.
func (a *App) ServiceStartup(ctx context.Context, options application.ServiceOptions) error {
	a.ctx = ctx
	return nil
}

// SaveArticle fetches, extracts and stores the article at url.
// Returns ErrDuplicate (wrapped) when it is already in the library.
func (a *App) SaveArticle(url string) (*ArticleDTO, error) {
	saved, err := a.library.SaveArticle(a.ctx, url)
	if err != nil {
		return nil, err
	}
	return toArticleDTO(saved), nil
}

// GetArticle returns the full article for the reader view.
func (a *App) GetArticle(id string) (*ArticleDTO, error) {
	saved, err := a.library.GetArticle(a.ctx, id)
	if err != nil {
		return nil, err
	}
	return toArticleDTO(saved), nil
}

// ListArticles returns the library list entries, newest first.
func (a *App) ListArticles() ([]ArticleListItem, error) {
	articles, err := a.library.ListArticles(a.ctx)
	if err != nil {
		return nil, err
	}
	items := make([]ArticleListItem, 0, len(articles))
	for _, saved := range articles {
		items = append(items, toArticleListItem(saved))
	}
	return items, nil
}

func toArticleListItem(a *library.Article) ArticleListItem {
	readingTime := (a.ReadingTimeSeconds + 59) / 60 // ceil to minutes
	return ArticleListItem{
		ID:          a.ID,
		Title:       a.Title,
		Description: a.Description,
		Publisher:   a.Publisher,
		Authors:     a.Authors,
		PublishedAt: a.PublishedAt,
		ReadingTime: readingTime,
		Status:      a.Status,
	}
}

func toArticleDTO(a *library.Article) *ArticleDTO {
	if a.Authors == nil {
		a.Authors = []string{}
	}
	if a.Tags == nil {
		a.Tags = []string{}
	}
	return &ArticleDTO{
		ID:                 a.ID,
		URL:                a.URL,
		CanonicalURL:       a.CanonicalURL,
		Title:              a.Title,
		Description:        a.Description,
		Publisher:          a.Publisher,
		Authors:            a.Authors,
		Tags:               a.Tags,
		PublishedAt:        a.PublishedAt,
		ModifiedAt:         a.ModifiedAt,
		ContentHTML:        a.ContentHTML,
		Document:           a.Document,
		WordCount:          a.WordCount,
		ReadingTimeSeconds: a.ReadingTimeSeconds,
		Status:             a.Status,
		Language:           a.Language,
		CreatedAt:          a.CreatedAt,
	}
}

// errDuplicateSaved lets the frontend distinguish "already saved" from
// other failures via wails error string matching.
var errDuplicateSaved = library.ErrDuplicate
