use super::{safe_url, RenderedPage};
use serde::Deserialize;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{
    webview::{NewWindowResponse, PermissionResponse},
    AppHandle, WebviewUrl, WebviewWindowBuilder,
};
use url::Url;

const RENDER_TIMEOUT: Duration = Duration::from_secs(15);
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_RENDERED_HTML: usize = 16 << 20;
const READY_TITLE: &str = "__slate_render_ready__";
const READY_SCRIPT: &str = r#"(() => {
  if (window.top !== window) return;
  const readyTitle = "__slate_render_ready__";
  const host = location.hostname.toLowerCase();
  const xHost = host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com";
  const parts = location.pathname.split("/").filter(Boolean);
  const xArticle = xHost && parts.length === 3 && parts[1] === "article" && /^\d+$/.test(parts[2]);
  const hasLargeImage = (root) => Array.from((root || document).querySelectorAll("img")).some(
    (img) => img.naturalWidth > 2 && img.naturalHeight > 2
  );
  const xBodyReady = () => {
    const body = document.querySelector(".x-article-body");
    if (body) return (body.textContent || "").trim().length > 0 || hasLargeImage(body);
    const part = document.querySelector('[data-article-part="body"]');
    return !!(part && part.querySelector("p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, img"));
  };
  const bodyText = () => document.body ? (document.body.innerText || "").trim() : "";
  const useful = () => {
    if (xArticle) return xBodyReady();
    const text = bodyText();
    if (xHost) return xBodyReady() || text.length >= 200;
    if (text.length >= 200) return true;
    return Array.from(document.images || []).some(
      (img) => img.naturalWidth >= 100 && img.naturalHeight >= 100
    );
  };
  const settledAtLoad = () => {
    if (xHost) return false;
    const text = bodyText();
    return text.length > 0 && !/^(loading|please wait|just a moment|enable javascript)[.!… ]*$/i.test(text);
  };
  let signaled = false;
  let observer = null;
  const signal = () => {
    if (signaled) return;
    signaled = true;
    if (observer) observer.disconnect();
    window.__slate_render_original_title__ = document.title;
    document.title = readyTitle;
  };
  const check = (atLoad) => {
    if (signaled || document.readyState !== "complete") return;
    if (useful() || (atLoad && settledAtLoad())) signal();
  };
  const start = () => {
    check(true);
    if (signaled) return;
    observer = new MutationObserver(() => check(false));
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
})()"#;
const SNAPSHOT_SCRIPT: &str = r#"(() => {
  if (Object.prototype.hasOwnProperty.call(window, "__slate_render_original_title__")) {
    document.title = window.__slate_render_original_title__;
    delete window.__slate_render_original_title__;
  }
  return {
    url: location.href,
    html: document.documentElement ? document.documentElement.outerHTML : ""
  };
})()"#;

#[derive(Deserialize)]
struct Snapshot {
    url: String,
    html: String,
}

pub(crate) async fn page(app: &AppHandle, url: Url) -> Option<RenderedPage> {
    let (tx, rx) = mpsc::channel();
    let sender = Arc::new(Mutex::new(Some(tx)));
    let requested = url.clone();
    let title_sender = sender.clone();
    let title_requested = requested.clone();
    let label = format!("render-{}", uuid::Uuid::new_v4().simple());
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .resizable(false)
        .decorations(false)
        .incognito(true)
        .inner_size(1280.0, 900.0)
        .initialization_script(READY_SCRIPT)
        .on_navigation(|url| safe_url(url, false))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_document_title_changed(move |window, title| {
            if title != READY_TITLE {
                return;
            }
            let Some(tx) = title_sender.lock().ok().and_then(|mut slot| slot.take()) else {
                return;
            };
            let requested = title_requested.clone();
            let _ = window.eval_with_callback(SNAPSHOT_SCRIPT, move |result| {
                let _ = tx.send(parse_snapshot(&result, &requested));
            });
        })
        .build()
        .ok()?;
    let rendered = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(RENDER_TIMEOUT).ok().flatten()
    })
    .await
    .ok()
    .flatten();
    let rendered = match rendered {
        Some(rendered) => Some(rendered),
        None => snapshot_without_signal(&window, &requested).await,
    };
    let _ = window.destroy();
    rendered
}

async fn snapshot_without_signal(
    window: &tauri::WebviewWindow,
    requested: &Url,
) -> Option<RenderedPage> {
    let (tx, rx) = mpsc::channel();
    let requested = requested.clone();
    window
        .eval_with_callback(SNAPSHOT_SCRIPT, move |result| {
            let _ = tx.send(parse_snapshot(&result, &requested));
        })
        .ok()?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(SNAPSHOT_TIMEOUT).ok().flatten())
        .await
        .ok()
        .flatten()
}

fn parse_snapshot(value: &str, requested: &Url) -> Option<RenderedPage> {
    let snapshot = serde_json::from_str::<Snapshot>(value).ok().or_else(|| {
        serde_json::from_str::<String>(value)
            .ok()
            .and_then(|inner| serde_json::from_str::<Snapshot>(&inner).ok())
    })?;
    if snapshot.html.len() > MAX_RENDERED_HTML {
        return None;
    }
    let url = Url::parse(&snapshot.url)
        .ok()
        .filter(|url| safe_url(url, false))
        .unwrap_or_else(|| requested.clone());
    Some(RenderedPage {
        html: snapshot.html,
        url,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn requested() -> Url {
        Url::parse("https://example.test/article").unwrap()
    }

    #[test]
    fn parses_direct_and_json_encoded_snapshots() {
        let direct = r#"{"url":"https://example.test/final","html":"<p>Rendered</p>"}"#;
        let encoded = serde_json::to_string(direct).unwrap();
        for value in [direct, encoded.as_str()] {
            let page = parse_snapshot(value, &requested()).unwrap();
            assert_eq!(page.url.as_str(), "https://example.test/final");
            assert_eq!(page.html, "<p>Rendered</p>");
        }
    }

    #[test]
    fn rejects_invalid_snapshots_and_unsafe_or_missing_urls() {
        assert!(parse_snapshot("not json", &requested()).is_none());
        let unsafe_url = r#"{"url":"javascript:alert(1)","html":"<p>Rendered</p>"}"#;
        assert_eq!(
            parse_snapshot(unsafe_url, &requested()).unwrap().url,
            requested()
        );
        let huge = serde_json::json!({
            "url": "https://example.test/final",
            "html": "x".repeat(MAX_RENDERED_HTML + 1),
        });
        assert!(parse_snapshot(&huge.to_string(), &requested()).is_none());
    }
}
