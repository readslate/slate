package article

import (
	"bytes"
	"context"
	"errors"
	"fmt"

	"github.com/PuerkitoBio/goquery"

	"slate/internal/document"
)

// ErrNoContent is returned when no meaningful article body could be located
// on the page.
var ErrNoContent = errors.New("could not find article content")

// Extractor fetches a URL and turns the page into an ExtractedArticle.
// Site-specific extractors can implement this interface and be layered on
// top of DefaultExtractor later.
type Extractor interface {
	Extract(ctx context.Context, rawURL string) (*ExtractedArticle, error)
}

// DefaultExtractor is the generic extraction pipeline used for every site
// that does not need a dedicated extractor.
type DefaultExtractor struct {
	fetcher  *Fetcher
	metadata *MetadataExtractor
	content  *ContentExtractor
}

// NewDefaultExtractor builds a DefaultExtractor with sane defaults.
func NewDefaultExtractor() *DefaultExtractor {
	return &DefaultExtractor{
		fetcher:  NewFetcher(),
		metadata: NewMetadataExtractor(),
		content:  newContentExtractor(),
	}
}

// Extract runs the pipeline: validate → fetch → parse → metadata → content.
// Metadata extraction and content extraction are independent stages; a page
// with unusable body text still fails with ErrNoContent even if metadata
// was found, and vice versa.
func (e *DefaultExtractor) Extract(ctx context.Context, rawURL string) (*ExtractedArticle, error) {
	if err := ValidateURL(rawURL); err != nil {
		return nil, err
	}

	body, finalURL, err := e.fetcher.Fetch(ctx, rawURL)
	if err != nil {
		return nil, err
	}

	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("parse HTML: %w", err)
	}

	meta := e.metadata.Extract(doc, finalURL)

	root := e.content.FindArticleRoot(doc)
	if root.Length() == 0 {
		return nil, ErrNoContent
	}

	e.content.Clean(root)

	contentHTML := e.content.Normalize(root, finalURL)
	docModel, docErr := document.FromHTML(contentHTML, meta.Title)
	contentText := ""
	if docErr == nil && docModel != nil {
		contentText = docModel.PlainText()
	} else {
		// Conversion is best-effort: keep the legacy text rather than losing
		// an otherwise readable article.
		contentText = e.content.Text(root)
		docModel = nil
	}
	if len(contentText) < minContentTextLength {
		// Most likely a client-rendered SPA or a non-article page; those
		// need a site-specific extractor or a headless fetch later.
		return nil, ErrNoContent
	}

	return &ExtractedArticle{
		SourceURL:        rawURL,
		CanonicalURL:     meta.CanonicalURL,
		Metadata:         meta,
		ContentHTML:      contentHTML,
		ContentText:      contentText,
		Document:         docModel,
		ExtractionMethod: "default",
	}, nil
}
