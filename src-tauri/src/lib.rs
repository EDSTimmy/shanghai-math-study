mod gemini_client;

use gemini_client::{
    antigravity_bridge_chat_stream, antigravity_bridge_request, call_deepseek_chat,
    call_deepseek_chat_turn, call_gemini_chat_turn, call_gemini_interaction, control_local_bridge,
    export_html_report, get_local_bridge_status, test_deepseek_connection, test_gemini_connection,
};

#[cfg(target_os = "linux")]
fn terminate_own_webkit_web_processes() {
    use std::fs;
    use std::process::Command;

    let my_pid = std::process::id();
    let Ok(entries) = fs::read_dir("/proc") else {
        return;
    };
    let mut target_pids: Vec<String> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let pid_str = name.to_string_lossy();
        if !pid_str.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let proc_dir = entry.path();
        let Ok(comm) = fs::read_to_string(proc_dir.join("comm")) else {
            continue;
        };
        if !comm.trim().starts_with("WebKitWebProces") {
            continue;
        }
        let Ok(stat) = fs::read_to_string(proc_dir.join("stat")) else {
            continue;
        };
        // /proc/<pid>/stat 格式: "<pid> (<comm>) <state> <ppid> ..."，需定位最后一个 ')' 防止 comm 含括号/空格
        if let Some(rparen) = stat.rfind(')') {
            let after = stat[rparen + 1..].trim_start();
            let mut fields = after.split_whitespace();
            let _state = fields.next();
            if let Some(ppid_str) = fields.next() {
                if ppid_str.parse::<u32>().ok() == Some(my_pid) {
                    target_pids.push(pid_str.into_owned());
                }
            }
        }
    }

    if !target_pids.is_empty() {
        let mut cmd = Command::new("/bin/kill");
        cmd.arg("-TERM");
        for pid in &target_pids {
            cmd.arg(pid);
        }
        let _ = cmd.status();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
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
        .on_window_event(|window, event| {
            #[cfg(target_os = "linux")]
            {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if window.label() == "main" {
                        // WebKitGTK 2.52 + NVIDIA 专有驱动在 WebKitWebProcess 调用 C exit(0) 时存在
                        // libEGL_nvidia 全局析构与 SkiaGPUWorker/ThreadedCompositor TLS 析构竞态导致退出 SIGSEGV。
                        // 在销毁 WebView 之前先向本进程直属 WebKitWebProcess 发送 SIGTERM 绕过该驱动析构 Bug，
                        // 同时保留运行期满血 RTX 独显渲染且实现退出 0 崩溃、0 coredump。
                        api.prevent_close();
                        let _ = window.hide();
                        terminate_own_webkit_web_processes();
                        std::process::exit(0);
                    }
                }
            }
            #[cfg(not(target_os = "linux"))]
            let _ = (window, event);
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
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    app.run(|_app_handle, event| {
        #[cfg(target_os = "linux")]
        if let tauri::RunEvent::Exit = event {
            terminate_own_webkit_web_processes();
        }
        #[cfg(not(target_os = "linux"))]
        let _ = event;
    });
}
