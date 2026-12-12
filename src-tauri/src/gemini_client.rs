use base64::Engine as _;
use reqwest::Proxy;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::IpAddr;
use std::time::Duration;
use tauri::{Emitter, Manager};

const INTERACTIONS_ENDPOINT: &str = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION: &str = "2026-05-20";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiRequest {
    pub api_key: String,
    pub model: String,
    pub proxy_url: Option<String>,
    pub input_blocks: Value,
    pub response_schema: Option<Value>,
    pub enable_code_execution: bool,
    pub system_instruction: Option<String>,
    pub thinking_level: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLogEntry {
    pub kind: String,
    pub content: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiResponse {
    pub text: String,
    pub code_logs: Vec<CodeLogEntry>,
    pub usage: Option<Value>,
    pub raw_status: String,
    pub model_used: String,
    pub retry_count: u32,
    pub code_execution_used: bool,
}

fn build_http_client_with_timeout(proxy_url: Option<&str>, timeout_secs: u64) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(15));

    if let Some(raw_proxy) = proxy_url {
        let trimmed = raw_proxy.trim();
        if !trimmed.is_empty() {
            let proxy = Proxy::all(trimmed).map_err(|e| format!("代理地址无效 ({trimmed}): {e}"))?;
            builder = builder.proxy(proxy);
        }
    }

    builder
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

fn build_http_client(proxy_url: Option<&str>) -> Result<reqwest::Client, String> {
    build_http_client_with_timeout(proxy_url, 180)
}

fn model_supports_xhigh(model: &str) -> bool {
    let m = model.trim().to_ascii_lowercase();
    m == "gemini-4-hydrogen" || m == "gemini-4-neon"
}

fn resolve_thinking_level(model: &str, requested: Option<&str>) -> &'static str {
    let norm = requested.unwrap_or("high").trim().to_ascii_lowercase();
    match norm.as_str() {
        "low" => "low",
        "medium" => "medium",
        "xhigh" => {
            if model_supports_xhigh(model) {
                "xhigh"
            } else {
                "high"
            }
        }
        _ => "high",
    }
}

fn jitter_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| (d.subsec_millis() as u64) % 600)
        .unwrap_or(0)
}

fn build_payload(req: &GeminiRequest, include_schema: bool, include_tools: bool) -> Value {
    let effective_thinking = resolve_thinking_level(&req.model, req.thinking_level.as_deref());
    let mut body = json!({
        "model": req.model,
        "input": req.input_blocks,
        "generation_config": {
            "thinking_level": effective_thinking
        }
    });

    if let Some(sys) = &req.system_instruction {
        let trimmed = sys.trim();
        if !trimmed.is_empty() {
            body["system_instruction"] = Value::String(trimmed.to_string());
        }
    }

    if include_schema {
        if let Some(schema) = &req.response_schema {
            body["response_format"] = json!({
                "type": "text",
                "mime_type": "application/json",
                "schema": schema
            });
        }
    }

    if include_tools && req.enable_code_execution {
        body["tools"] = json!([{ "type": "code_execution" }]);
    }

    body
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatImagePart {
    pub data: String,
    pub mime_type: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnMsg {
    pub role: String,
    pub text: String,
    pub images: Option<Vec<ChatImagePart>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiChatTurnRequest {
    pub api_key: String,
    pub model: String,
    pub proxy_url: Option<String>,
    pub system_instruction: Option<String>,
    pub thinking_level: Option<String>,
    pub enable_code_execution: bool,
    pub messages: Vec<ChatTurnMsg>,
}

async fn execute_gemini_with_retry(
    client: &reqwest::Client,
    api_key: &str,
    model: &str,
    build_for: &(dyn Fn(bool) -> Value + Sync),
    enable_code_execution: bool,
) -> Result<GeminiResponse, String> {
    const BACKOFF_MS: [u64; 3] = [1800, 4200, 8000];
    let mut use_tools = enable_code_execution;
    let mut retry_count: u32 = 0;
    let mut backoff_idx: usize = 0;
    let mut stripped_tools_retried = false;

    let (status, body_text) = loop {
        let payload = build_for(use_tools);
        match post_interaction(client, api_key, &payload).await {
            Ok((st, body)) => {
                // 对 503/500/504 仅在当前模型下做指数退避重试，且保持 code_execution 不被静默关闭
                if (st == 503 || st == 500 || st == 504) && backoff_idx < BACKOFF_MS.len() {
                    let wait_ms = BACKOFF_MS[backoff_idx] + jitter_ms();
                    backoff_idx += 1;
                    retry_count += 1;
                    tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                    continue;
                }
                // 仅当 400 参数组合不兼容时才尝试剥离 code_execution 重试一次
                if st == 400 && use_tools && !stripped_tools_retried {
                    stripped_tools_retried = true;
                    use_tools = false;
                    continue;
                }
                break (st, body);
            }
            Err(err_msg) => {
                if backoff_idx < BACKOFF_MS.len() {
                    let wait_ms = BACKOFF_MS[backoff_idx] + jitter_ms();
                    backoff_idx += 1;
                    retry_count += 1;
                    tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                    continue;
                }
                return Err(err_msg);
            }
        }
    };

    if status == 429 {
        return Err(format!(
            "RATE_LIMITED: 触发 Gemini API 免费额度频率/日限流 (HTTP 429)。建议等待几十秒重试，或切换其他可用通道继续。详情: {}",
            body_text.chars().take(260).collect::<String>()
        ));
    }

    if status == 503 || status == 500 || status == 504 {
        return Err(format!(
            "SERVICE_UNAVAILABLE: 当前模型 ({model}) 正处于服务器高峰拥堵 (HTTP {status})，已自动重试 {retry_count} 次。你的密钥与网络正常，建议稍后重试或切换其他模型。"
        ));
    }

    if !(200..300).contains(&status) {
        return Err(format!(
            "Gemini API 返回错误 (HTTP {status}): {}",
            body_text.chars().take(400).collect::<String>()
        ));
    }

    let parsed: Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("解析 Gemini 响应 JSON 失败: {e}"))?;
    let mut result = parse_interaction_response(&parsed);

    // 若开启 code_execution 时模型只运行了代码未输出最终文本，关闭 tools 再直出一次
    if result.text.trim().is_empty() && use_tools {
        let retry_payload = build_for(false);
        if let Ok((st2, body2)) = post_interaction(client, api_key, &retry_payload).await {
            if (200..300).contains(&st2) {
                if let Ok(parsed2) = serde_json::from_str::<Value>(&body2) {
                    result = parse_interaction_response(&parsed2);
                    use_tools = false;
                }
            }
        }
    }

    if result.text.trim().is_empty() {
        return Err(format!(
            "Gemini 未返回有效文本内容（status={}，原始片段：{}），请重试或切换模型。",
            result.raw_status,
            body_text.chars().take(260).collect::<String>()
        ));
    }

    result.model_used = model.to_string();
    result.retry_count = retry_count;
    result.code_execution_used = use_tools;
    Ok(result)
}

fn parse_interaction_response(json_val: &Value) -> GeminiResponse {
    let mut texts: Vec<String> = Vec::new();
    let mut code_logs: Vec<CodeLogEntry> = Vec::new();

    if let Some(steps) = json_val.get("steps").and_then(|v| v.as_array()) {
        for step in steps {
            let step_type = step.get("type").and_then(|v| v.as_str()).unwrap_or("");
            match step_type {
                "model_output" => {
                    if let Some(contents) = step.get("content").and_then(|v| v.as_array()) {
                        for item in contents {
                            if item.get("type").and_then(|v| v.as_str()) == Some("text") {
                                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                                    texts.push(t.to_string());
                                }
                            }
                        }
                    }
                }
                "code_execution_call" => {
                    if let Some(code) = step
                        .get("arguments")
                        .and_then(|a| a.get("code"))
                        .and_then(|v| v.as_str())
                    {
                        code_logs.push(CodeLogEntry {
                            kind: "code".to_string(),
                            content: code.to_string(),
                        });
                    }
                }
                "code_execution_result" => {
                    let result_str = step
                        .get("result")
                        .map(|r| {
                            if let Some(s) = r.as_str() {
                                s.to_string()
                            } else {
                                r.to_string()
                            }
                        })
                        .unwrap_or_default();
                    if !result_str.is_empty() {
                        code_logs.push(CodeLogEntry {
                            kind: "result".to_string(),
                            content: result_str,
                        });
                    }
                }
                _ => {}
            }
        }
    }

    // 兼容部分响应将直接文本放在 outputs 数组里
    if texts.is_empty() {
        if let Some(outputs) = json_val.get("outputs").and_then(|v| v.as_array()) {
            for item in outputs {
                if item.get("type").and_then(|v| v.as_str()) == Some("text") {
                    if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                        texts.push(t.to_string());
                    }
                }
            }
        }
    }

    let raw_status = json_val
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();

    let usage = json_val.get("usage").cloned();

    GeminiResponse {
        text: texts.join("\n"),
        code_logs,
        usage,
        raw_status,
        model_used: String::new(),
        retry_count: 0,
        code_execution_used: false,
    }
}

async fn post_interaction(
    client: &reqwest::Client,
    api_key: &str,
    payload: &Value,
) -> Result<(u16, String), String> {
    let resp = client
        .post(INTERACTIONS_ENDPOINT)
        .header("x-goog-api-key", api_key.trim())
        .header("Content-Type", "application/json")
        .header("Api-Revision", API_REVISION)
        .json(payload)
        .send()
        .await
        .map_err(|e| {
            format!(
                "网络请求失败（若在手机上使用非 TUN 代理，请在设置填写本地代理如 http://127.0.0.1:7890 或切为剪贴板模式）: {e}"
            )
        })?;

    let status = resp.status().as_u16();
    let body_text = resp
        .text()
        .await
        .map_err(|e| format!("读取响应体失败: {e}"))?;

    Ok((status, body_text))
}

#[tauri::command]
pub async fn call_gemini_interaction(req: GeminiRequest) -> Result<GeminiResponse, String> {
    if req.api_key.trim().is_empty() {
        return Err("未配置 Gemini API Key，请先在设置中填写或切换为「半自动剪贴板桥接模式」。".to_string());
    }

    let client = build_http_client(req.proxy_url.as_deref())?;
    let build_for = |use_tools: bool| build_payload(&req, true, use_tools);
    execute_gemini_with_retry(
        &client,
        &req.api_key,
        &req.model,
        &build_for,
        req.enable_code_execution,
    )
    .await
}

#[tauri::command]
pub async fn call_gemini_chat_turn(req: GeminiChatTurnRequest) -> Result<GeminiResponse, String> {
    if req.api_key.trim().is_empty() {
        return Err("未配置 Gemini API Key，请先在「设置」填写 Gemini API Key。".to_string());
    }
    let client = build_http_client(req.proxy_url.as_deref())?;
    let effective_thinking = resolve_thinking_level(&req.model, req.thinking_level.as_deref());

    let mut steps: Vec<Value> = Vec::new();
    for msg in &req.messages {
        let mut content_blocks: Vec<Value> = Vec::new();
        if msg.role != "assistant" && msg.role != "model" {
            if let Some(imgs) = &msg.images {
                for img in imgs {
                    content_blocks.push(json!({
                        "type": "image",
                        "data": img.data,
                        "mime_type": img.mime_type
                    }));
                }
            }
        }
        if !msg.text.trim().is_empty() || content_blocks.is_empty() {
            content_blocks.push(json!({
                "type": "text",
                "text": msg.text
            }));
        }
        let step_type = if msg.role == "assistant" || msg.role == "model" {
            "model_output"
        } else {
            "user_input"
        };
        steps.push(json!({
            "type": step_type,
            "content": content_blocks
        }));
    }

    let build_for = |use_tools: bool| {
        let mut body = json!({
            "model": req.model,
            "input": steps,
            "generation_config": {
                "thinking_level": effective_thinking
            }
        });
        if let Some(sys) = &req.system_instruction {
            let trimmed = sys.trim();
            if !trimmed.is_empty() {
                body["system_instruction"] = Value::String(trimmed.to_string());
            }
        }
        if use_tools && req.enable_code_execution {
            body["tools"] = json!([{ "type": "code_execution" }]);
        }
        body
    };

    execute_gemini_with_retry(
        &client,
        &req.api_key,
        &req.model,
        &build_for,
        req.enable_code_execution,
    )
    .await
}

#[tauri::command]
pub async fn test_gemini_connection(
    api_key: String,
    model: String,
    proxy_url: Option<String>,
) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("请先填写 Google AI Studio API Key（AIzaSy...），再点击测试连通性。".to_string());
    }

    let started = std::time::Instant::now();
    let client = build_http_client_with_timeout(proxy_url.as_deref(), 25)?;

    let target_model = if model.trim().is_empty() {
        "gemini-4-hydrogen".to_string()
    } else {
        model
    };

    let payload = json!({
        "model": target_model,
        "input": [{"type": "text", "text": "Reply with exactly: OK"}],
        "generation_config": {
            "thinking_level": "low"
        }
    });

    let (mut status, mut body_text) = post_interaction(&client, &api_key, &payload)
        .await
        .map_err(|e| format!("连通测试失败（请检查网络或代理设置）: {e}"))?;

    if status == 503 {
        tokio::time::sleep(Duration::from_millis(1800 + jitter_ms())).await;
        if let Ok((st2, body2)) = post_interaction(&client, &api_key, &payload).await {
            status = st2;
            body_text = body2;
        }
    }

    if status == 401 || status == 403 {
        return Err(format!(
            "API Key 鉴权失败 (HTTP {status})，请检查 Key 是否正确或所在地区/网络节点是否支持访问 Gemini API。"
        ));
    }
    if status == 404 {
        return Err(format!(
            "模型 {target_model} 不可用或路径不存在 (HTTP 404)，建议切回 gemini-4-hydrogen。"
        ));
    }
    if status == 429 {
        return Err("触发 Gemini API 频率/日限流 (HTTP 429)，说明网络和 Key 均连通有效，可稍后重试或切至剪贴板模式。".to_string());
    }
    if status == 503 {
        return Err(format!(
            "API Key 与网络连通正常，但当前模型 ({target_model}) 正处于服务器高峰拥堵 (HTTP 503)。可稍后重试，或在错题解析遇拥堵时一键改用 DeepSeek / 剪贴板。"
        ));
    }
    if !(200..300).contains(&status) {
        return Err(format!(
            "Gemini API 返回异常 (HTTP {status}): {}",
            body_text.chars().take(260).collect::<String>()
        ));
    }

    let elapsed_ms = started.elapsed().as_millis();
    let parsed: Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("解析响应 JSON 失败: {e}"))?;
    let res = parse_interaction_response(&parsed);
    let preview = if res.text.trim().is_empty() {
        "OK".to_string()
    } else {
        res.text.trim().chars().take(40).collect()
    };

    Ok(format!(
        "连接成功！模型：{target_model}，耗时：{elapsed_ms} ms，回复：{preview}"
    ))
}

// =========================================================================
// Antigravity 电脑端（家庭局域网受控 ACP 协作桥接）命令（强制 .no_proxy() 与内网校验）
// =========================================================================

fn validate_lan_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("请先在「设置」填写电脑端局域网地址（例如 http://192.168.1.12:18765）".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|e| format!("局域网地址格式无效 ({trimmed}): {e}"))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("局域网地址仅支持 http:// 或 https://".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "局域网地址缺少主机名".to_string())?
        .trim_start_matches('[')
        .trim_end_matches(']');
    let low_host = host.to_ascii_lowercase();
    let is_local_name = low_host == "localhost" || low_host.ends_with(".local");
    let is_private_ip = if let Ok(ip) = host.parse::<IpAddr>() {
        match ip {
            IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
            IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00,
        }
    } else {
        false
    };
    if !is_local_name && !is_private_ip {
        return Err(format!(
            "安全策略拦截：Antigravity 协作服务仅允许连接家庭局域网私有 IP / localhost，拒绝访问外部主机 ({host})"
        ));
    }
    Ok(trimmed.to_string())
}

fn build_lan_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| format!("创建局域网客户端失败: {e}"))
}

#[cfg(target_os = "linux")]
fn read_local_bridge_port_and_token() -> Result<(u16, String), String> {
    let home = std::env::var("HOME").map_err(|_| "未找到 HOME 环境变量".to_string())?;
    let cfg_path = std::path::PathBuf::from(home)
        .join(".config")
        .join("com.timmy.mathstudy")
        .join("bridge_config.json");
    let mut port: u16 = 18765;
    let mut token = String::new();
    if cfg_path.exists() {
        if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                if let Some(p) = parsed.get("port").and_then(|v| v.as_u64()) {
                    port = p as u16;
                }
                if let Some(t) = parsed.get("token").and_then(|v| v.as_str()) {
                    token = t.trim().to_string();
                }
            }
        }
    }
    Ok((port, token))
}

#[cfg(target_os = "linux")]
async fn resolve_local_bridge_target() -> Result<(String, String), String> {
    let (mut port, mut token) = read_local_bridge_port_and_token()?;
    let service_active = std::process::Command::new("systemctl")
        .args(["--user", "is-active", "--quiet", "mathstudy-agy-bridge.service"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    if !service_active {
        let _ = std::process::Command::new("systemctl")
            .args(["--user", "start", "mathstudy-agy-bridge.service"])
            .status();
        let probe_client = build_lan_client(3)?;
        for _ in 0..16 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if let Ok((p2, t2)) = read_local_bridge_port_and_token() {
                port = p2;
                token = t2;
            }
            let health_url = format!("http://127.0.0.1:{port}/v1/mathstudy/health");
            if let Ok(r) = probe_client.get(&health_url).send().await {
                if r.status().is_success() && !token.is_empty() {
                    break;
                }
            }
        }
    }

    if token.is_empty() {
        return Err(
            "本机 Antigravity ACP/MCP 服务尚未生成配对凭证，请在「设置」中点击启动或重启本机服务。"
                .to_string(),
        );
    }
    Ok((format!("http://127.0.0.1:{port}"), token))
}

async fn resolve_bridge_connection(
    raw_base_url: &str,
    raw_token: Option<&str>,
) -> Result<(String, Option<String>), String> {
    let trimmed_url = raw_base_url.trim();
    let trimmed_tok = raw_token.unwrap_or("").trim();

    #[cfg(target_os = "linux")]
    {
        let wants_local = trimmed_url.is_empty()
            || trimmed_url.eq_ignore_ascii_case("local")
            || trimmed_url.eq_ignore_ascii_case("auto")
            || trimmed_url.eq_ignore_ascii_case("mcp");
        if wants_local {
            let (local_url, local_tok) = resolve_local_bridge_target().await?;
            return Ok((local_url, Some(local_tok)));
        }
        // 兼容旧配置若仍保存 127.0.0.1/localhost，自动同步最新本机密钥防止重置密钥后失配
        if trimmed_url.contains("127.0.0.1") || trimmed_url.contains("localhost") {
            if let Ok((local_url, local_tok)) = resolve_local_bridge_target().await {
                return Ok((local_url, Some(local_tok)));
            }
        }
    }

    let base = validate_lan_base_url(trimmed_url)?;
    let tok_opt = if trimmed_tok.is_empty() {
        None
    } else {
        Some(trimmed_tok.to_string())
    };
    Ok((base, tok_opt))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyBridgeHttpRequest {
    pub base_url: String,
    pub token: Option<String>,
    pub method: String,
    pub path: String,
    pub body: Option<Value>,
    pub timeout_secs: Option<u64>,
}

#[tauri::command]
pub async fn antigravity_bridge_request(req: AgyBridgeHttpRequest) -> Result<Value, String> {
    let (base, resolved_token) =
        resolve_bridge_connection(&req.base_url, req.token.as_deref()).await?;
    if !req.path.starts_with("/v1/mathstudy/") {
        return Err(format!("非法的桥接接口路径: {}", req.path));
    }
    let url = format!("{base}{}", req.path);
    let client = build_lan_client(req.timeout_secs.unwrap_or(45))?;

    let mut builder = if req.method.eq_ignore_ascii_case("POST") {
        let mut b = client.post(&url);
        if let Some(body) = &req.body {
            b = b.json(body);
        } else {
            b = b.json(&json!({}));
        }
        b
    } else {
        client.get(&url)
    };

    if let Some(tok) = &resolved_token {
        let t = tok.trim();
        if !t.is_empty() {
            builder = builder.header("Authorization", format!("Bearer {t}"));
        }
    }

    let resp = builder
        .send()
        .await
        .map_err(|e| format!("连接电脑端 Antigravity 服务失败（请确认同一 Wi-Fi 且电脑服务运行中）: {e}"))?;
    let status = resp.status().as_u16();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取电脑端服务响应失败: {e}"))?;

    if status == 401 {
        return Err("Antigravity 局域网配对 Token 无效或过期 (HTTP 401)，请检查设置中的配对密钥。".to_string());
    }
    if status == 403 {
        return Err("电脑端拒绝非家庭局域网连接 (HTTP 403)。".to_string());
    }
    if !(200..300).contains(&status) {
        return Err(format!(
            "电脑端 Antigravity 服务返回错误 (HTTP {status}): {}",
            text.chars().take(300).collect::<String>()
        ));
    }
    serde_json::from_str::<Value>(&text)
        .map_err(|e| format!("解析电脑端服务 JSON 失败: {e}"))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyChatStreamRequest {
    pub stream_id: String,
    pub base_url: String,
    pub token: String,
    pub body: Value,
}

#[tauri::command]
pub async fn antigravity_bridge_chat_stream(
    app: tauri::AppHandle,
    req: AgyChatStreamRequest,
) -> Result<Value, String> {
    let (base, resolved_token) =
        resolve_bridge_connection(&req.base_url, Some(req.token.as_str())).await?;
    let url = format!("{base}/v1/mathstudy/chat/stream");
    let client = build_lan_client(320)?;

    let mut req_builder = client.post(&url).json(&req.body);
    if let Some(tok) = &resolved_token {
        if !tok.trim().is_empty() {
            req_builder = req_builder.header("Authorization", format!("Bearer {}", tok.trim()));
        }
    }
    let mut resp = req_builder
        .send()
        .await
        .map_err(|e| format!("连接电脑端 Antigravity 对话流失败: {e}"))?;

    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!("电脑端对话请求失败 (HTTP {status}): {err_body}"));
    }

    let mut buf: Vec<u8> = Vec::new();
    let mut final_text = String::new();
    let mut final_sid = String::new();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取对话流失败: {e}"))?
    {
        buf.extend_from_slice(&chunk);
        while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            let line_bytes: Vec<u8> = buf.drain(..=pos).collect();
            let line_str = String::from_utf8_lossy(&line_bytes).trim().to_string();
            if line_str.is_empty() {
                continue;
            }
            if let Ok(ev) = serde_json::from_str::<Value>(&line_str) {
                let ev_type = ev.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if ev_type == "session" {
                    if let Some(s) = ev.get("sessionId").and_then(|v| v.as_str()) {
                        final_sid = s.to_string();
                    }
                } else if ev_type == "chunk" {
                    if let Some(t) = ev.get("text").and_then(|v| v.as_str()) {
                        final_text.push_str(t);
                    }
                } else if ev_type == "done" {
                    if let Some(s) = ev.get("sessionId").and_then(|v| v.as_str()) {
                        final_sid = s.to_string();
                    }
                    if let Some(t) = ev.get("text").and_then(|v| v.as_str()) {
                        if !t.is_empty() {
                            final_text = t.to_string();
                        }
                    }
                } else if ev_type == "error" {
                    let msg = ev
                        .get("message")
                        .and_then(|v| v.as_str())
                        .unwrap_or("电脑端对话执行出错");
                    let _ = app.emit(
                        "agy-chat-stream",
                        json!({ "streamId": req.stream_id, "event": ev }),
                    );
                    return Err(msg.to_string());
                }
                let _ = app.emit(
                    "agy-chat-stream",
                    json!({ "streamId": req.stream_id, "event": ev }),
                );
            }
        }
    }

    Ok(json!({
        "text": final_text,
        "sessionId": final_sid
    }))
}

#[cfg(target_os = "linux")]
fn read_local_bridge_snapshot() -> Result<Value, String> {
    let home = std::env::var("HOME").map_err(|_| "未找到 HOME 环境变量".to_string())?;
    let data_dir = std::path::PathBuf::from(home)
        .join(".config")
        .join("com.timmy.mathstudy");
    let cfg_path = data_dir.join("bridge_config.json");
    let agent_path = data_dir
        .join("agy_workspace")
        .join(".agents")
        .join("agents")
        .join("math-mistake-solver")
        .join("agent.md");
    let db_path = data_dir.join("mathstudy.db");

    let mut port: u16 = 18765;
    let mut token = String::new();
    if cfg_path.exists() {
        if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                if let Some(p) = parsed.get("port").and_then(|v| v.as_u64()) {
                    port = p as u16;
                }
                if let Some(t) = parsed.get("token").and_then(|v| v.as_str()) {
                    token = t.to_string();
                }
            }
        }
    }

    let service_active = std::process::Command::new("systemctl")
        .args(["--user", "is-active", "--quiet", "mathstudy-agy-bridge.service"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    let mut lan_ips: Vec<String> = Vec::new();
    if let Ok(out) = std::process::Command::new("ip")
        .args(["-4", "-o", "addr", "show", "up"])
        .output()
    {
        let stdout = String::from_utf8_lossy(&out.stdout);
        for line in stdout.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 4 {
                continue;
            }
            let iface = parts[1].to_ascii_lowercase();
            if iface.starts_with("lo")
                || iface.contains("meta")
                || iface.contains("tun")
                || iface.contains("tap")
                || iface.contains("docker")
                || iface.contains("veth")
            {
                continue;
            }
            let ip = parts[3].split('/').next().unwrap_or("");
            if ip.starts_with("127.") || ip.starts_with("198.18.") || ip.starts_with("198.19.") {
                continue;
            }
            if !ip.is_empty() && !lan_ips.iter().any(|x| x == ip) {
                lan_ips.push(ip.to_string());
            }
        }
    }

    let lan_urls: Vec<String> = lan_ips
        .iter()
        .map(|ip| format!("http://{ip}:{port}"))
        .collect();

    Ok(json!({
        "supported": true,
        "serviceActive": service_active,
        "port": port,
        "token": token,
        "lanIps": lan_ips,
        "lanUrls": lan_urls,
        "agentMdPath": agent_path.to_string_lossy().to_string(),
        "dbPath": db_path.to_string_lossy().to_string(),
    }))
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn get_local_bridge_status() -> Result<Value, String> {
    read_local_bridge_snapshot()
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn get_local_bridge_status() -> Result<Value, String> {
    Ok(json!({ "supported": false }))
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn control_local_bridge(action: String) -> Result<Value, String> {
    let home = std::env::var("HOME").map_err(|_| "未找到 HOME 环境变量".to_string())?;
    let cfg_path = std::path::PathBuf::from(home)
        .join(".config")
        .join("com.timmy.mathstudy")
        .join("bridge_config.json");

    if action == "reset_token" {
        use std::os::unix::fs::PermissionsExt;
        let mut cur: Value = if cfg_path.exists() {
            std::fs::read_to_string(&cfg_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_else(|| json!({ "port": 18765 }))
        } else {
            json!({ "port": 18765 })
        };
        let mut bytes = [0u8; 24];
        let filled_from_urandom = std::fs::File::open("/dev/urandom")
            .and_then(|mut f| std::io::Read::read_exact(&mut f, &mut bytes))
            .is_ok();
        if !filled_from_urandom {
            for (idx, b) in bytes.iter_mut().enumerate() {
                let t = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0);
                *b = ((t >> ((idx % 8) * 5)) as u8) ^ ((idx as u8).wrapping_mul(73));
            }
        }
        let next_token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
        if let Some(obj) = cur.as_object_mut() {
            obj.insert("token".to_string(), Value::String(next_token));
        }
        if let Some(parent) = cfg_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&cfg_path, serde_json::to_string_pretty(&cur).unwrap_or_default())
            .map_err(|e| format!("写入桥接配置文件失败: {e}"))?;
        let _ = std::fs::set_permissions(&cfg_path, std::fs::Permissions::from_mode(0o600));
        let _ = std::process::Command::new("systemctl")
            .args(["--user", "restart", "mathstudy-agy-bridge.service"])
            .status();
        return read_local_bridge_snapshot();
    }

    let sys_cmd = match action.as_str() {
        "start" | "stop" | "restart" => action.as_str(),
        _ => return Err(format!("不支持的服务操作: {action}")),
    };
    let st = std::process::Command::new("systemctl")
        .args(["--user", sys_cmd, "mathstudy-agy-bridge.service"])
        .status()
        .map_err(|e| format!("执行 systemctl --user {sys_cmd} 失败: {e}"))?;
    if !st.success() {
        return Err(format!("systemd 服务控制 {sys_cmd} 未成功，请确认用户态服务已安装。"));
    }
    std::thread::sleep(Duration::from_millis(500));
    read_local_bridge_snapshot()
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn control_local_bridge(_action: String) -> Result<Value, String> {
    Ok(json!({ "supported": false }))
}

#[tauri::command]
pub fn export_html_report(
    app: tauri::AppHandle,
    filename: String,
    html_content: String,
) -> Result<String, String> {
    let safe_name: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let final_name = if safe_name.ends_with(".html") {
        safe_name
    } else {
        format!("{safe_name}.html")
    };

    let base_dir = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("无法获取导出目录: {e}"))?;

    let export_dir = base_dir.join("MathStudyExports");
    std::fs::create_dir_all(&export_dir)
        .map_err(|e| format!("创建导出目录失败 ({}): {e}", export_dir.display()))?;

    let target = export_dir.join(final_name);
    std::fs::write(&target, html_content.as_bytes())
        .map_err(|e| format!("写入导出文件失败: {e}"))?;

    Ok(target.to_string_lossy().to_string())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSeekRequest {
    pub api_key: String,
    pub model: String,
    pub base_url: Option<String>,
    pub proxy_url: Option<String>,
    pub system_instruction: Option<String>,
    pub prompt_text: String,
    pub media_blocks: Option<Value>,
    pub enable_thinking: Option<bool>,
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSeekChatTurnRequest {
    pub api_key: String,
    pub model: String,
    pub base_url: Option<String>,
    pub proxy_url: Option<String>,
    pub system_instruction: Option<String>,
    pub enable_thinking: Option<bool>,
    pub reasoning_effort: Option<String>,
    pub messages: Vec<ChatTurnMsg>,
}

fn resolve_deepseek_thinking(
    effort: Option<&str>,
    enable_thinking: Option<bool>,
) -> (bool, Option<&'static str>) {
    if let Some(raw) = effort {
        let norm = raw.trim().to_ascii_lowercase();
        match norm.as_str() {
            "none" | "off" | "disabled" => return (false, None),
            "low" | "minimal" => return (true, Some("low")),
            "max" | "ultra" => return (true, Some("max")),
            "high" | "medium" | "xhigh" | "" => return (true, Some("high")),
            _ => return (true, Some("high")),
        }
    }
    if enable_thinking == Some(false) {
        (false, None)
    } else {
        (true, Some("high"))
    }
}

fn normalize_deepseek_model(model: &str) -> String {
    let trimmed = model.trim();
    if trimmed.is_empty() || trimmed == "deepseek-chat" || trimmed == "deepseek-reasoner" {
        "deepseek-flash".to_string()
    } else {
        trimmed.to_string()
    }
}

fn resolve_deepseek_base(base_url: Option<&str>) -> String {
    let raw = base_url.unwrap_or("").trim();
    let trimmed = if raw.is_empty() {
        "https://api.deepseek.com"
    } else {
        raw.trim_end_matches('/')
    };
    let stripped = trimmed
        .strip_suffix("/chat/completions")
        .unwrap_or(trimmed)
        .trim_end_matches('/');
    if stripped.is_empty() {
        "https://api.deepseek.com".to_string()
    } else {
        stripped.to_string()
    }
}

async fn upload_pdf_to_deepseek(
    client: &reqwest::Client,
    files_url: &str,
    api_key: &str,
    b64_pdf: &str,
) -> Result<String, String> {
    let pdf_bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_pdf.trim())
        .map_err(|e| format!("解码 PDF Base64 数据失败: {e}"))?;

    let file_part = reqwest::multipart::Part::bytes(pdf_bytes)
        .file_name("paper.pdf")
        .mime_str("application/pdf")
        .map_err(|e| format!("构建 PDF 上传请求失败: {e}"))?;

    // DeepSeek Files API 要求 purpose 字段在 file 之前
    let form = reqwest::multipart::Form::new()
        .text("purpose", "rich_layout_recognition")
        .part("file", file_part);

    let resp = client
        .post(files_url)
        .header("Authorization", format!("Bearer {}", api_key.trim()))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("上传 PDF 至 DeepSeek Files API 失败: {e}"))?;

    let status = resp.status().as_u16();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("读取 DeepSeek Files API 响应失败: {e}"))?;

    if !(200..300).contains(&status) {
        return Err(format!(
            "DeepSeek 解析 PDF 失败 (HTTP {status}): {}",
            body.chars().take(280).collect::<String>()
        ));
    }

    let parsed: Value = serde_json::from_str(&body)
        .map_err(|e| format!("解析 DeepSeek Files 响应 JSON 失败: {e}"))?;
    let file_id = parsed
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if file_id.is_empty() {
        return Err(format!("DeepSeek Files API 未返回有效的 file_id: {body}"));
    }
    Ok(file_id)
}

fn extract_deepseek_text(parsed: &Value) -> String {
    let message = parsed
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("message"));

    if let Some(msg) = message {
        if let Some(content) = msg.get("content").and_then(|v| v.as_str()) {
            if !content.trim().is_empty() {
                return content.to_string();
            }
        }
        if let Some(reasoning) = msg.get("reasoning_content").and_then(|v| v.as_str()) {
            if !reasoning.trim().is_empty() {
                return reasoning.to_string();
            }
        }
    }
    String::new()
}

#[tauri::command]
pub async fn call_deepseek_chat(req: DeepSeekRequest) -> Result<GeminiResponse, String> {
    if req.api_key.trim().is_empty() {
        return Err("未配置 DeepSeek API Key，请先在设置中填写或切换为其他推理通道。".to_string());
    }

    let base = resolve_deepseek_base(req.base_url.as_deref());
    let endpoint = format!("{base}/chat/completions");
    let files_endpoint = format!("{base}/files");
    let target_model = normalize_deepseek_model(&req.model);
    let (thinking_enabled, effort_level) =
        resolve_deepseek_thinking(req.reasoning_effort.as_deref(), req.enable_thinking);
    let client = build_http_client_with_timeout(req.proxy_url.as_deref(), 150)?;

    let media_items = req
        .media_blocks
        .as_ref()
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut content_parts: Vec<Value> = Vec::new();
    for item in &media_items {
        let block_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if block_type == "document" {
            if target_model == "deepseek-v4-pro" {
                return Err("当前所选 deepseek-v4-pro 仅支持纯文本，请切至 deepseek-flash（原生视觉与文件解析）处理 PDF。".to_string());
            }
            if let Some(data) = item.get("data").and_then(|v| v.as_str()) {
                let file_id =
                    upload_pdf_to_deepseek(&client, &files_endpoint, &req.api_key, data).await?;
                content_parts.push(json!({
                    "type": "file",
                    "file_id": file_id
                }));
            }
        } else if block_type == "image" {
            if target_model == "deepseek-v4-pro" {
                return Err("当前所选 deepseek-v4-pro 仅支持纯文本，请切至 deepseek-flash（原生视觉多模态）以直接识图。".to_string());
            }
            if let (Some(data), Some(mime)) = (
                item.get("data").and_then(|v| v.as_str()),
                item.get("mime_type").and_then(|v| v.as_str()),
            ) {
                content_parts.push(json!({
                    "type": "image_url",
                    "image_url": {
                        "url": format!("data:{mime};base64,{data}"),
                        "detail": "high"
                    }
                }));
            }
        }
    }

    let mut messages: Vec<Value> = Vec::new();
    if let Some(sys) = &req.system_instruction {
        let trimmed = sys.trim();
        if !trimmed.is_empty() {
            messages.push(json!({
                "role": "system",
                "content": trimmed
            }));
        }
    }

    if content_parts.is_empty() {
        messages.push(json!({
            "role": "user",
            "content": req.prompt_text
        }));
    } else {
        content_parts.push(json!({
            "type": "text",
            "text": req.prompt_text
        }));
        messages.push(json!({
            "role": "user",
            "content": content_parts
        }));
    }

    let wants_json = req.prompt_text.to_ascii_lowercase().contains("json")
        || req
            .system_instruction
            .as_deref()
            .unwrap_or("")
            .to_ascii_lowercase()
            .contains("json");

    // DeepSeek V4 官方规范：thinking 开关 + reasoning_effort (low/high/max)，开启思考模式时禁止传 temperature
    let mut payload = json!({
        "model": target_model,
        "messages": messages,
        "stream": false,
        "thinking": {
            "type": if thinking_enabled { "enabled" } else { "disabled" }
        }
    });
    if let Some(eff) = effort_level {
        payload["reasoning_effort"] = json!(eff);
    }
    if wants_json {
        payload["response_format"] = json!({ "type": "json_object" });
    }
    if !thinking_enabled {
        payload["temperature"] = json!(0.2);
    }

    execute_deepseek_with_compat(&client, &endpoint, &req.api_key, &target_model, payload).await
}

async fn execute_deepseek_with_compat(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    target_model: &str,
    mut payload: Value,
) -> Result<GeminiResponse, String> {
    let send_deepseek = |body: &Value| {
        client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key.trim()))
            .header("Content-Type", "application/json")
            .json(body)
            .send()
    };

    let mut resp = send_deepseek(&payload)
        .await
        .map_err(|e| format!("DeepSeek 网络请求失败（请检查网络、接口地址或代理配置）: {e}"))?;

    let mut status = resp.status().as_u16();
    let mut body_text = resp
        .text()
        .await
        .map_err(|e| format!("读取 DeepSeek 响应体失败: {e}"))?;

    // 兼容部分自定义 OpenAI 兼容网关不支持 reasoning_effort / thinking / response_format 字段（至多降级重试 3 次）
    for _ in 0..3 {
        if status != 400 {
            break;
        }
        let mut stripped = false;
        if let Some(obj) = payload.as_object_mut() {
            if (body_text.contains("reasoning_effort") || body_text.contains("effort"))
                && obj.remove("reasoning_effort").is_some()
            {
                stripped = true;
            }
            if body_text.contains("thinking") && obj.remove("thinking").is_some() {
                stripped = true;
            }
            if body_text.contains("response_format") && obj.remove("response_format").is_some() {
                stripped = true;
            }
        }
        if !stripped {
            break;
        }
        resp = send_deepseek(&payload)
            .await
            .map_err(|e| format!("DeepSeek 重试请求失败: {e}"))?;
        status = resp.status().as_u16();
        body_text = resp
            .text()
            .await
            .map_err(|e| format!("读取 DeepSeek 重试响应体失败: {e}"))?;
    }

    if status == 401 || status == 403 {
        return Err(format!("DeepSeek API Key 鉴权失败 (HTTP {status})，请检查密钥是否正确。"));
    }
    if status == 402 {
        return Err("DeepSeek 账号余额不足 (HTTP 402)，请充值或切换其他模型通道。".to_string());
    }
    if status == 404 {
        return Err(format!("DeepSeek 接口地址或模型 {target_model} 不存在 (HTTP 404)。"));
    }
    if status == 429 {
        return Err(format!(
            "RATE_LIMITED: 触发 DeepSeek API 频率限制 (HTTP 429)，请稍后重试或切换模型。详情: {}",
            body_text.chars().take(240).collect::<String>()
        ));
    }
    if !(200..300).contains(&status) {
        return Err(format!(
            "DeepSeek API 返回错误 (HTTP {status}): {}",
            body_text.chars().take(360).collect::<String>()
        ));
    }

    let mut parsed: Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("解析 DeepSeek 响应 JSON 失败: {e}"))?;
    let mut text = extract_deepseek_text(&parsed);

    // 兜底 DeepSeek json_object 模式偶发返回空白 content：去掉 response_format 后自动重跑一次
    let had_response_format = payload
        .as_object()
        .map(|o| o.contains_key("response_format"))
        .unwrap_or(false);
    if text.trim().is_empty() && had_response_format {
        if let Some(obj) = payload.as_object_mut() {
            obj.remove("response_format");
        }
        if let Ok(resp2) = send_deepseek(&payload).await {
            let st2 = resp2.status().as_u16();
            if (200..300).contains(&st2) {
                if let Ok(body2) = resp2.text().await {
                    if let Ok(parsed2) = serde_json::from_str::<Value>(&body2) {
                        parsed = parsed2;
                        text = extract_deepseek_text(&parsed);
                    }
                }
            }
        }
    }

    if text.trim().is_empty() {
        return Err("DeepSeek 未返回有效文本内容，请检查提示词或重试。".to_string());
    }

    Ok(GeminiResponse {
        text,
        code_logs: Vec::new(),
        usage: parsed.get("usage").cloned(),
        raw_status: "completed".to_string(),
        model_used: target_model.to_string(),
        retry_count: 0,
        code_execution_used: false,
    })
}

#[tauri::command]
pub async fn call_deepseek_chat_turn(req: DeepSeekChatTurnRequest) -> Result<GeminiResponse, String> {
    if req.api_key.trim().is_empty() {
        return Err("未配置 DeepSeek API Key，请先在「设置」中填写 DeepSeek API Key。".to_string());
    }

    let base = resolve_deepseek_base(req.base_url.as_deref());
    let endpoint = format!("{base}/chat/completions");
    let target_model = normalize_deepseek_model(&req.model);
    let (thinking_enabled, effort_level) =
        resolve_deepseek_thinking(req.reasoning_effort.as_deref(), req.enable_thinking);
    let client = build_http_client_with_timeout(req.proxy_url.as_deref(), 150)?;

    let mut messages: Vec<Value> = Vec::new();
    if let Some(sys) = &req.system_instruction {
        let trimmed = sys.trim();
        if !trimmed.is_empty() {
            messages.push(json!({
                "role": "system",
                "content": trimmed
            }));
        }
    }

    for msg in &req.messages {
        let role = if msg.role == "assistant" || msg.role == "model" {
            "assistant"
        } else {
            "user"
        };
        let has_imgs = role == "user" && msg.images.as_ref().map(|v| !v.is_empty()).unwrap_or(false);
        if has_imgs {
            if target_model == "deepseek-v4-pro" {
                return Err("当前所选 deepseek-v4-pro 仅支持纯文本，含图片提问请切换至 deepseek-flash。".to_string());
            }
            let mut parts: Vec<Value> = Vec::new();
            if let Some(imgs) = &msg.images {
                for img in imgs {
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:{};base64,{}", img.mime_type, img.data),
                            "detail": "high"
                        }
                    }));
                }
            }
            parts.push(json!({
                "type": "text",
                "text": msg.text
            }));
            messages.push(json!({
                "role": role,
                "content": parts
            }));
        } else {
            messages.push(json!({
                "role": role,
                "content": msg.text
            }));
        }
    }

    let mut payload = json!({
        "model": target_model,
        "messages": messages,
        "stream": false,
        "thinking": {
            "type": if thinking_enabled { "enabled" } else { "disabled" }
        }
    });
    if let Some(eff) = effort_level {
        payload["reasoning_effort"] = json!(eff);
    }
    if !thinking_enabled {
        payload["temperature"] = json!(0.2);
    }

    execute_deepseek_with_compat(&client, &endpoint, &req.api_key, &target_model, payload).await
}

#[tauri::command]
pub async fn test_deepseek_connection(
    api_key: String,
    model: String,
    base_url: Option<String>,
    proxy_url: Option<String>,
) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("请先填写 DeepSeek API Key，再点击测试连通性。".to_string());
    }

    let started = std::time::Instant::now();
    let base = resolve_deepseek_base(base_url.as_deref());
    let endpoint = format!("{base}/chat/completions");
    let target_model = normalize_deepseek_model(&model);
    let client = build_http_client_with_timeout(proxy_url.as_deref(), 25)?;

    let mut payload = json!({
        "model": target_model,
        "messages": [{"role": "user", "content": "Reply with exactly: OK"}],
        "stream": false,
        "thinking": { "type": "disabled" }
    });

    let mut resp = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key.trim()))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("DeepSeek 连通测试失败（请检查网络、接口地址或代理）: {e}"))?;

    let mut status = resp.status().as_u16();
    let mut body_text = resp
        .text()
        .await
        .map_err(|e| format!("读取响应体失败: {e}"))?;

    if status == 400 && body_text.contains("thinking") {
        if let Some(obj) = payload.as_object_mut() {
            obj.remove("thinking");
        }
        resp = client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key.trim()))
            .header("Content-Type", "application/json")
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("DeepSeek 连通测试失败: {e}"))?;
        status = resp.status().as_u16();
        body_text = resp
            .text()
            .await
            .map_err(|e| format!("读取响应体失败: {e}"))?;
    }

    if status == 401 || status == 403 {
        return Err(format!("DeepSeek API Key 鉴权失败 (HTTP {status})，请核对密钥。"));
    }
    if status == 402 {
        return Err("DeepSeek 账号余额不足 (HTTP 402)，但接口连通正常。".to_string());
    }
    if status == 404 {
        return Err(format!("DeepSeek 模型 {target_model} 或接口地址不可用 (HTTP 404)。"));
    }
    if status == 429 {
        return Err("触发 DeepSeek API 频率限制 (HTTP 429)，说明网络与密钥有效，请稍后重试。".to_string());
    }
    if !(200..300).contains(&status) {
        return Err(format!(
            "DeepSeek API 返回异常 (HTTP {status}): {}",
            body_text.chars().take(260).collect::<String>()
        ));
    }

    let elapsed_ms = started.elapsed().as_millis();
    let parsed: Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("解析响应 JSON 失败: {e}"))?;
    let text = extract_deepseek_text(&parsed);
    let preview: String = if text.trim().is_empty() {
        "OK".to_string()
    } else {
        text.trim().chars().take(40).collect()
    };

    Ok(format!(
        "连接成功！模型：{target_model}，耗时：{elapsed_ms} ms，回复：{preview}"
    ))
}
