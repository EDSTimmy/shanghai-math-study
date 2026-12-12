mod gemini_client;

use gemini_client::{
    antigravity_bridge_chat_stream, antigravity_bridge_request, call_deepseek_chat,
    call_deepseek_chat_turn, call_gemini_chat_turn, call_gemini_interaction, control_local_bridge,
    export_html_report, get_local_bridge_status, test_deepseek_connection, test_gemini_connection,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "linux")]
            {
                use tauri::Manager;
                use webkit2gtk::{HardwareAccelerationPolicy, SettingsExt, WebViewExt};
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.with_webview(|wv| {
                        let webview = wv.inner();
                        if let Some(settings) = webview.settings() {
                            settings.set_hardware_acceleration_policy(
                                HardwareAccelerationPolicy::Always,
                            );
                            settings.set_enable_webgl(true);
                            settings.set_enable_smooth_scrolling(true);
                            settings.set_enable_page_cache(true);
                        }
                    });
                }
            }
            #[cfg(not(target_os = "linux"))]
            let _ = app;
            Ok(())
        })
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            call_gemini_interaction,
            call_gemini_chat_turn,
            test_gemini_connection,
            call_deepseek_chat,
            call_deepseek_chat_turn,
            test_deepseek_connection,
            antigravity_bridge_request,
            antigravity_bridge_chat_stream,
            get_local_bridge_status,
            control_local_bridge,
            export_html_report
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
