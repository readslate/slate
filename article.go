package main

import (
	"time"

	"slate/internal/document"
)

// ArticleListItem is the lightweight shape the library list view uses.
type ArticleListItem struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Description string     `json:"description"`
	Publisher   string     `json:"publisher"`
	Authors     []string   `json:"authors"`
	PublishedAt *time.Time `json:"publishedAt"`
	ReadingTime int        `json:"readingTime"`
	Status      string     `json:"status"`
}

// ArticleDTO is the full article shape handed to the reader view.
type ArticleDTO struct {
	ID                 string             `json:"id"`
	URL                string             `json:"url"`
	CanonicalURL       string             `json:"canonicalUrl"`
	Title              string             `json:"title"`
	Description        string             `json:"description"`
	Publisher          string             `json:"publisher"`
	Authors            []string           `json:"authors"`
	Tags               []string           `json:"tags"`
	PublishedAt        *time.Time         `json:"publishedAt"`
	ModifiedAt         *time.Time         `json:"modifiedAt"`
	ContentHTML        string             `json:"contentHtml"`
	Document           *document.Document `json:"document"`
	WordCount          int                `json:"wordCount"`
	ReadingTimeSeconds int                `json:"readingTimeSeconds"`
	Status             string             `json:"status"`
	Language           string             `json:"language"`
	CreatedAt          time.Time          `json:"createdAt"`
}
