import DOMPurify from "dompurify";
import { forwardRef, useMemo } from "react";

// ArticleContent renders the extracted article HTML. The backend normalizes
// the markup to a whitelist at extraction time; this second pass is defense
// in depth before the HTML reaches the DOM. All styling lives under
// .reader-content in style.css.
export const ArticleContent = forwardRef<HTMLDivElement, { html: string }>(function ArticleContent(
  { html },
  ref,
) {
  const safeHTML = useMemo(
    () => DOMPurify.sanitize(html, { USE_PROFILES: { html: true } }),
    [html],
  );

  if (!safeHTML) {
    return (
      <>
        <div ref={ref} className="reader-content" />
        <p className="font-sans text-sm text-muted">
          No readable content was extracted for this article. Use the original link above to read it
          at its source.
        </p>
      </>
    );
  }

  return (
    <div ref={ref} className="reader-content" dangerouslySetInnerHTML={{ __html: safeHTML }} />
  );
});
