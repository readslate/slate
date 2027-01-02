mod extract;
mod library;

use library::highlights::Highlight;
use library::{
    Article, ArticleListItem, ArticleMetadataInput, Library, ReadingProgress, SearchResult,
};
use std::sync::Mutex;
use tauri::{Manager, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

struct AppState {
    client: reqwest::Client,
    library: Mutex<Library>,
}

impl AppState {
    fn with_library<T>(
        &self,
        operation: impl FnOnce(&mut Library) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut library = self.library.lock().map_err(|_| "Library is unavailable")?;
        operation(&mut library)
    }
}

#[tauri::command]
async fn list_highlights(
    article_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<Highlight>, String> {
    state.with_library(|library| library.highlights(&article_id))
}

#[tauri::command]
async fn create_highlight(
    article_id: String,
    start_offset: u32,
    end_offset: u32,
    exact: String,
    state: State<'_, AppState>,
) -> Result<Highlight, String> {
    state.with_library(|library| {
        library.create_highlight(&article_id, start_offset, end_offset, &exact)
    })
}

#[tauri::command]
async fn update_highlight_note(
    article_id: String,
    highlight_id: String,
    note: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    state.with_library(|library| {
        library.update_highlight_note(&article_id, &highlight_id, note.as_deref())
    })
}

#[tauri::command]
async fn delete_highlight(
    article_id: String,
    highlight_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.with_library(|library| library.delete_highlight(&article_id, &highlight_id))
}

#[tauri::command]
async fn search_articles(
    query: String,
    state: State<'_, AppState>,
) -> Result<Vec<SearchResult>, String> {
    state.with_library(|library| library.search(&query).map_err(library::sql_error))
}

#[tauri::command]
async fn list_articles(
    archived: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Vec<ArticleListItem>, String> {
    state.with_library(|library| {
        library
            .list(archived.unwrap_or(false))
            .map_err(library::sql_error)
    })
}

#[tauri::command]
async fn set_article_archived(
    article_id: String,
    archived: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.with_library(|library| library.set_archived(&article_id, archived))
}

#[tauri::command]
async fn delete_article(article_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.with_library(|library| library.delete(&article_id).map_err(library::sql_error))
}

#[tauri::command]
async fn update_article_metadata(
    article_id: String,
    details: ArticleMetadataInput,
    state: State<'_, AppState>,
) -> Result<Article, String> {
    state.with_library(|library| library.update_metadata(&article_id, details))
}

#[tauri::command]
async fn reset_article_metadata(
    article_id: String,
    state: State<'_, AppState>,
) -> Result<Article, String> {
    state.with_library(|library| library.reset_metadata(&article_id))
}

#[tauri::command]
async fn save_reading_progress(
    article_id: String,
    progress: ReadingProgress,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.with_library(|library| {
        library
            .save_progress(&article_id, progress)
            .map_err(library::sql_error)
    })
}

#[tauri::command]
async fn get_article(id: String, state: State<'_, AppState>) -> Result<Article, String> {
    state.with_library(|library| {
        library
            .get(&id)
            .map_err(library::sql_error)?
            .ok_or_else(|| "Article was not found".into())
    })
}

#[tauri::command]
async fn save_article(
    app: tauri::AppHandle,
    url: String,
    state: State<'_, AppState>,
) -> Result<Article, String> {
    let url = url.trim();
    let parsed = url
        .split_once("://")
        .and_then(|(_, authority)| (!authority.starts_with('/')).then_some(()))
        .and_then(|()| Url::parse(url).ok())
        .filter(|parsed| extract::safe_url(parsed, false))
        .ok_or("Enter a full URL starting with http:// or https://")?;
    if state.with_library(|library| library.contains(url).map_err(library::sql_error))? {
        return Err("Article already saved".into());
    }
    let (body, final_url) = match extract::fetch(&state.client, parsed).await {
        Ok(fetched) => fetched,
        Err(error) => {
            #[cfg(desktop)]
            if error.allows_rendered_fallback() {
                if let Some(rendered_url) = error.url() {
                    if let Some(page) = extract::render::page(&app, rendered_url.clone()).await {
                        if let Some(extracted) = extract::rendered_article(&page) {
                            return state.with_library(|library| library.save(url, extracted));
                        }
                    }
                }
            }
            return Err(error.into());
        }
    };
    let extraction_url = final_url.clone();
    let extracted =
        tauri::async_runtime::spawn_blocking(move || extract::article(&body, &extraction_url))
            .await
            .map_err(|error| format!("Extract article: {error}"))??;
    #[cfg(desktop)]
    let rendered = if extracted.needs_rendered_fallback() {
        extract::render::page(&app, final_url).await
    } else {
        None
    };
    #[cfg(not(desktop))]
    let rendered: Option<extract::RenderedPage> = {
        let _ = (&app, final_url);
        None
    };
    let extracted = extract::rendered_fallback(extracted, rendered.as_ref())?;
    state.with_library(|library| library.save(url, extracted))
}

#[tauri::command]
fn open_article_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(&url)
        .ok()
        .filter(|url| extract::safe_url(url, true))
        .ok_or("Unsupported link")?;
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

fn local_navigation(url: &Url, dev_url: Option<&Url>) -> bool {
    let local = matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    );
    local || dev_url.is_some_and(|dev| url.origin() == dev.origin())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let mut path = app.path().app_data_dir()?.join("slate.db");
            if !cfg!(mobile) {
                if let Some(override_path) = std::env::var_os("SLATE_DB_PATH") {
                    path = override_path.into();
                }
            }
            app.manage(AppState {
                client: extract::client()?,
                library: Mutex::new(Library::open(&path)?),
            });
            let dev_url = if cfg!(debug_assertions) {
                app.config().build.dev_url.clone()
            } else {
                None
            };
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_navigation(move |url| local_navigation(url, dev_url.as_ref()))
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_highlights,
            create_highlight,
            update_highlight_note,
            delete_highlight,
            list_articles,
            search_articles,
            set_article_archived,
            delete_article,
            get_article,
            update_article_metadata,
            reset_article_metadata,
            save_reading_progress,
            save_article,
            open_article_link
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Slate");
}
