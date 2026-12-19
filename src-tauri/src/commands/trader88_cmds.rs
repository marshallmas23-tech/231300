//! trader88_cmds: ADA Trader optional mode (analysis only).
//!
//! ADA Trader never places, modifies or cancels orders, and — unlike
//! `chat_with_vision` — its analysis command NEVER executes guidance tags
//! (`[POINT:…]` would click). The raw model reply is returned to the ADA Trader
//! window, which parses its own JSON contract and draws highlights on its own
//! chart.

use tauri::{AppHandle, Manager};

use crate::ai;
use crate::config;

/// Window label of the ADA Trader window (also listed in capabilities/default.json).
pub const TRADER88_WINDOW_LABEL: &str = "trader-88";

fn guide_monitors(window: &tauri::WebviewWindow) -> Result<Vec<xcap::Monitor>, String> {
    if window.label() != TRADER88_WINDOW_LABEL {
        return Err("Open ADA Trader first.".into());
    }
    xcap::Monitor::all().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn trader_displays(window: tauri::WebviewWindow) -> Result<Vec<u32>, String> {
    guide_monitors(&window)?
        .iter()
        .map(|m| m.id().map_err(|e| e.to_string()))
        .collect()
}

#[tauri::command]
pub async fn trader_frame(
    window: tauri::WebviewWindow,
    id: u32,
) -> Result<crate::screen::capture::ScreenImage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let monitors = guide_monitors(&window)?;
        let monitor = monitors
            .iter()
            .find(|m| m.id().ok() == Some(id))
            .ok_or("Display disconnected")?;
        crate::screen::capture::capture_monitor(monitor)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn trader_mark(
    window: tauri::WebviewWindow,
    app: AppHandle,
    id: u32,
    mark: Option<serde_json::Value>,
) -> Result<(), String> {
    use tauri::Emitter;
    let monitors = guide_monitors(&window)?;
    let index = monitors
        .iter()
        .position(|m| m.id().ok() == Some(id))
        .ok_or("Display disconnected")?;
    let label = format!("overlay-{index}");
    if mark.is_some() {
        let overlay = app
            .get_webview_window(&label)
            .ok_or("Display overlay unavailable")?;
        overlay
            .set_ignore_cursor_events(true)
            .map_err(|e| e.to_string())?;
        overlay.show().map_err(|e| e.to_string())?;
    }
    app.emit(
        "trader-guide",
        serde_json::json!({"label": label, "mark": mark}),
    )
    .map_err(|e| e.to_string())
}

/// Read the local user's market-data-only IBKR helper.
#[tauri::command]
pub async fn trader88_ibkr_snapshot(window: tauri::WebviewWindow) -> Result<String, String> {
    if window.label() != TRADER88_WINDOW_LABEL {
        return Err("Open ADA Trader to view IBKR data.".into());
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .map_err(|error| error.to_string())?;
    client
        .get("http://127.0.0.1:32188/v1/candles")
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map_err(|_| "Start the local IBKR connector to load stock candles.".to_string())?
        .text()
        .await
        .map_err(|error| error.to_string())
}

/// Parse `data:<mime>;base64,<b64>` URLs (or bare base64 PNG) into image inputs.
fn parse_image_inputs(images: &[String]) -> Vec<ai::ImageInput> {
    images
        .iter()
        .filter_map(|data_url| {
            if let Some(rest) = data_url.strip_prefix("data:") {
                let parts: Vec<&str> = rest.splitn(2, ';').collect();
                if parts.len() == 2 {
                    let b64 = parts[1].strip_prefix("base64,").unwrap_or(parts[1]);
                    Some(ai::ImageInput {
                        media_type: parts[0].to_string(),
                        data: b64.to_string(),
                    })
                } else {
                    None
                }
            } else if data_url.is_empty() {
                None
            } else {
                Some(ai::ImageInput {
                    media_type: "image/png".into(),
                    data: data_url.clone(),
                })
            }
        })
        .collect()
}

/// Analysis-only model call for ADA Trader. Returns the raw reply text.
/// Guidance tags are deliberately NOT executed here.
#[tauri::command]
pub async fn trader88_analyze(
    app: AppHandle,
    prompt: String,
    images: Vec<String>,
    model: Option<String>,
) -> Result<String, String> {
    let config = config::load_config(&app).unwrap_or_default();
    let msg = ai::ChatMessage {
        role: "user".into(),
        content: prompt,
    };
    let model =
        model.unwrap_or_else(|| ai::get_default_model(&config.ai, &config.ai.default_provider));
    let provider = ai::create_provider_for_model(&config.ai, &model).map_err(|e| format!("{e}"))?;
    let image_inputs = parse_image_inputs(&images);
    let response = if image_inputs.is_empty() {
        provider.chat(&[msg], &model).await
    } else {
        provider
            .chat_with_vision(&[msg], &model, &image_inputs)
            .await
    };
    response.map_err(|e| format!("{e}"))
}

/// Open (or focus) the separate ADA Trader window.
#[tauri::command]
pub async fn open_trader88_window(app: AppHandle) -> Result<(), String> {
    use tauri::webview::WebviewWindowBuilder;
    use tauri::WebviewUrl;

    if let Some(existing) = app.get_webview_window(TRADER88_WINDOW_LABEL) {
        existing.show().ok();
        existing.set_focus().ok();
        return Ok(());
    }

    WebviewWindowBuilder::new(
        &app,
        TRADER88_WINDOW_LABEL,
        WebviewUrl::App("trader88.html".into()),
    )
    .title("ADA Trader — ClickyX")
    .inner_size(1180.0, 760.0)
    .min_inner_size(820.0, 560.0)
    .resizable(true)
    .build()
    .map(|_| ())
    .map_err(|e| format!("Failed to open ADA Trader: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_data_urls_and_bare_base64() {
        let imgs = parse_image_inputs(&[
            "data:image/jpeg;base64,QUJD".to_string(),
            "UE5H".to_string(),
            String::new(),
            "data:broken".to_string(),
        ]);
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0].media_type, "image/jpeg");
        assert_eq!(imgs[0].data, "QUJD");
        assert_eq!(imgs[1].media_type, "image/png");
        assert_eq!(imgs[1].data, "UE5H");
    }
}
