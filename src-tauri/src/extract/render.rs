use super::{safe_url, RenderedPage};
use serde::Deserialize;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, PermissionResponse},
    AppHandle, WebviewUrl, WebviewWindowBuilder,
};
use url::Url;

const RENDER_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_RENDERED_HTML: usize = 16 << 20;
const SNAPSHOT_SCRIPT: &str = r#"(() => ({
  url: location.href,
  html: document.documentElement ? document.documentElement.outerHTML : ""
}))()"#;

#[derive(Deserialize)]
struct Snapshot {
    url: String,
    html: String,
}

pub(crate) async fn page(app: &AppHandle, url: Url) -> Option<RenderedPage> {
    let (tx, rx) = mpsc::channel();
    let sender = Arc::new(Mutex::new(Some(tx)));
    let requested = url.clone();
    let label = format!("render-{}", uuid::Uuid::new_v4().simple());
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .resizable(false)
        .decorations(false)
        .incognito(true)
        .inner_size(1280.0, 900.0)
        .on_navigation(|url| safe_url(url, false))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_page_load(move |window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let Some(tx) = sender.lock().ok().and_then(|mut slot| slot.take()) else {
                return;
            };
            let requested = requested.clone();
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
    let _ = window.destroy();
    rendered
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
