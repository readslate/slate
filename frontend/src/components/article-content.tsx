import DOMPurify from "dompurify";

// ArticleContent renders the extracted article HTML. The backend normalizes
// the markup to a whitelist at extraction time; this second pass is defense
// in depth before the HTML reaches the DOM. All styling lives under
// .reader-content in style.css.
export function ArticleContent({ html }: { html: string }) {
  const safeHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });

  if (!safeHTML) {
    return (
      <p className="text-sm text-muted">No content was extracted for this article.</p>
    );
  }

  return (
    <div className="reader-content" dangerouslySetInnerHTML={{ __html: safeHTML }} />
  );
}
