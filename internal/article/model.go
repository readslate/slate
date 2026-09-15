package article

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Metadata holds article metadata gathered from a page. Every field except
// Title is optional; pages legitimately omit any of them (a personal blog
// without an author is perfectly valid).
type Metadata struct {
	Title        string
	Description  string
	Authors      []string
	Publisher    string
	CanonicalURL string
	PublishedAt  *time.Time
	ModifiedAt   *time.Time
	Language     string
	ImageURL     string
	Tags         []string
}

// ExtractedArticle is the full result of extracting a page: metadata plus a
// cleaned HTML body and its plain-text representation.
type ExtractedArticle struct {
	SourceURL        string
	CanonicalURL     string
	Metadata         Metadata
	ContentHTML      string
	ContentText      string
	ExtractionMethod string
}

// ValidateURL rejects URLs that are not absolute http(s) links.
func ValidateURL(rawURL string) error {
	if strings.TrimSpace(rawURL) == "" {
		return errors.New("empty URL")
	}
	parsed, err := url.ParseRequestURI(rawURL)
	if err != nil {
		return fmt.Errorf("parse URL: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("unsupported URL scheme: %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return errors.New("missing URL host")
	}
	return nil
}
