package library

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"slate/internal/article"
)

// ErrDuplicate is returned by SaveArticle when the URL is already in the
// library; the existing article's ID is returned alongside it.
var ErrDuplicate = errors.New("article already saved")

// Service is the library business logic: dedupe, extraction and persistence.
type Service struct {
	extractor article.Extractor
	repo      *Repository
}

func NewService(extractor article.Extractor, repo *Repository) *Service {
	return &Service{extractor: extractor, repo: repo}
}

// SaveArticle extracts the page at url and stores it. Saving is idempotent
// per URL/canonical URL: an already-saved article short-circuits to
// ErrDuplicate instead of re-fetching.
func (s *Service) SaveArticle(ctx context.Context, url string) (*Article, error) {
	if strings.TrimSpace(url) == "" {
		return nil, errors.New("url is required")
	}

	if err := article.ValidateURL(url); err != nil {
		return nil, err
	}

	// Pre-extraction dedupe: skip work when the exact URL is known.
	exists, existingID, err := s.repo.ExistsByURL(ctx, url, url)
	if err != nil {
		return nil, fmt.Errorf("check for existing article: %w", err)
	}
	if exists {
		return nil, fmt.Errorf("%w: %s", ErrDuplicate, existingID)
	}

	ext, err := s.extractor.Extract(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("extract article: %w", err)
	}

	// Post-extraction dedupe: a redirect or the page's own canonical tag
	// may reveal that we already store this article under another URL.
	if ext.CanonicalURL != "" && ext.CanonicalURL != url {
		exists, existingID, err := s.repo.ExistsByURL(ctx, url, ext.CanonicalURL)
		if err != nil {
			return nil, fmt.Errorf("check canonical for existing article: %w", err)
		}
		if exists {
			return nil, fmt.Errorf("%w: %s", ErrDuplicate, existingID)
		}
	}

	saved := ArticleFromExtracted(ext)
	if err := s.repo.Save(ctx, saved); err != nil {
		return nil, fmt.Errorf("save article: %w", err)
	}
	return saved, nil
}

// GetArticle returns one stored article, mapping the repo's sentinel to the
// service-level sentinel.
func (s *Service) GetArticle(ctx context.Context, id string) (*Article, error) {
	a, err := s.repo.Get(ctx, id)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return a, nil
}

// ListArticles returns library entries in newest-first order.
func (s *Service) ListArticles(ctx context.Context) ([]*Article, error) {
	return s.repo.List(ctx)
}
