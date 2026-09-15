package article

import (
	htmlescape "html"
	"net/url"
	"strings"

	"github.com/PuerkitoBio/goquery"
	xhtml "golang.org/x/net/html"
)

// Aliases so content.go can walk goquery selections and raw html.Node trees
// side by side without colliding package names.
type (
	goquerySelection = goquery.Selection
	goqueryDocument  = goquery.Document
	htmlNode         = xhtml.Node
	urlURL           = url.URL
)

const (
	htmlNodeText     = xhtml.TextNode
	htmlNodeElement  = xhtml.ElementNode
	htmlNodeDocument = xhtml.DocumentNode
)

func htmlEscapeString(s string) string { return htmlescape.EscapeString(s) }

func renderChildren(sb *strings.Builder, n *htmlNode, base *urlURL) {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		renderNode(sb, c, base)
	}
}
