use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const DESIGN_FILE: &str = "kanvas.design.json";
static ID_SEQ: AtomicU64 = AtomicU64::new(1);
static SCENE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Default)]
pub struct McpState {
    port: OnceLock<u16>,
}

impl McpState {
    pub fn ensure_started(&self, app: &AppHandle) -> Result<u16, String> {
        if let Some(port) = self.port.get() {
            return Ok(*port);
        }
        let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let _ = self.port.set(port);

        let app_handle = app.clone();
        thread::spawn(move || {
            let Ok(rt) = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            else {
                return;
            };
            rt.block_on(async move {
                let Ok(async_listener) = TcpListener::from_std(listener) else {
                    return;
                };
                loop {
                    let Ok((stream, _)) = async_listener.accept().await else {
                        continue;
                    };
                    let app_conn = app_handle.clone();
                    tokio::spawn(async move {
                        let _ = handle_conn(stream, app_conn).await;
                    });
                }
            });
        });

        Ok(port)
    }
}

fn next_id(prefix: &str) -> String {
    let n = ID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{n}")
}

async fn handle_conn(mut stream: TcpStream, app: AppHandle) -> Result<(), std::io::Error> {
    let mut buf = Vec::with_capacity(8192);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_subslice(&buf, b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > 65536 {
            write_http(&mut stream, 400, "application/json", b"{}").await?;
            return Ok(());
        }
    };

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_str.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();

    let mut content_length = 0usize;
    let mut dir_header: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val.parse::<usize>().unwrap_or(0);
            } else if key == "x-kanvas-dir" {
                dir_header = Some(val.to_string());
            }
        }
    }

    while buf.len() < header_end + content_length {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    let body_bytes = &buf[header_end..buf.len().min(header_end + content_length)];

    if !path.starts_with("/mcp") {
        write_http(&mut stream, 404, "application/json", b"{}").await?;
        return Ok(());
    }

    match method.as_str() {
        "GET" => {
            write_http(&mut stream, 405, "application/json", b"{}").await?;
        }
        "DELETE" => {
            write_http(&mut stream, 200, "application/json", b"{}").await?;
        }
        "POST" => {
            let Ok(msg) = serde_json::from_slice::<Value>(body_bytes) else {
                write_http(&mut stream, 400, "application/json", b"{}").await?;
                return Ok(());
            };
            let id = msg.get("id").cloned();
            let rpc_method = msg.get("method").and_then(Value::as_str).unwrap_or("");

            // JSON-RPC notifications have no `id`.
            if id.is_none() || id == Some(Value::Null) {
                write_http(&mut stream, 202, "application/json", b"").await?;
                return Ok(());
            }
            let id = id.unwrap_or(Value::Null);

            let response = match rpc_method {
                "initialize" => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": { "tools": {} },
                        "serverInfo": { "name": "kanvas-mcp", "version": "0.1.0" }
                    }
                }),
                "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                "tools/list" => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "tools": tool_schemas() }
                }),
                "tools/call" => {
                    let params = msg.get("params").cloned().unwrap_or(Value::Null);
                    let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
                    let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                    let Some(dir) = dir_header.map(PathBuf::from) else {
                        return write_json(
                            &mut stream,
                            200,
                            &json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "isError": true,
                                    "content": [{ "type": "text", "text": "Missing x-kanvas-dir header" }]
                                }
                            }),
                        )
                        .await;
                    };
                    match execute_tool(&app, &dir, tool_name, &args) {
                        Ok(text) => json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": text }]
                            }
                        }),
                        Err(err) => json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "isError": true,
                                "content": [{ "type": "text", "text": err }]
                            }
                        }),
                    }
                }
                _ => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32601, "message": format!("Method not found: {rpc_method}") }
                }),
            };
            write_json(&mut stream, 200, &response).await?;
        }
        _ => {
            write_http(&mut stream, 405, "application/json", b"{}").await?;
        }
    }
    Ok(())
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

async fn write_json(stream: &mut TcpStream, status: u16, val: &Value) -> Result<(), std::io::Error> {
    let bytes = serde_json::to_vec(val).unwrap_or_else(|_| b"{}".to_vec());
    write_http(stream, status, "application/json", &bytes).await
}

async fn write_http(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
) -> Result<(), std::io::Error> {
    let reason = match status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    if !body.is_empty() {
        stream.write_all(body).await?;
    }
    stream.flush().await
}

fn tool_schemas() -> Value {
    json!([
        {
            "name": "canvas_list_frames",
            "description": "List all Design Frames on the canvas (metadata only: id, name, x, y, width, height, fill, childCount). Fast and lightweight.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "canvas_get_frame",
            "description": "Get full details and child elements of a single Design Frame by frameId (or frame name).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "frameId": { "type": "string", "description": "Frame id or exact frame name" }
                },
                "required": ["frameId"]
            }
        },
        {
            "name": "canvas_create_frame",
            "description": "Create a new Design Frame on the canvas and render it immediately.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "width": { "type": "number" },
                    "height": { "type": "number" },
                    "fill": { "type": "string" },
                    "stroke": { "type": "string" },
                    "radius": { "type": "number" },
                    "children": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["name", "width", "height"]
            }
        },
        {
            "name": "canvas_update_frame",
            "description": "Update properties (name, x, y, width, height, fill, stroke, radius) of an existing Design Frame without touching its children.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "frameId": { "type": "string" },
                    "name": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "width": { "type": "number" },
                    "height": { "type": "number" },
                    "fill": { "type": "string" },
                    "stroke": { "type": "string" },
                    "radius": { "type": "number" }
                },
                "required": ["frameId"]
            }
        },
        {
            "name": "canvas_add_elements",
            "description": "Append rect/text elements to a Design Frame and render them live on the canvas immediately. Call incrementally in logical batches for smooth realtime drawing.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "frameId": { "type": "string" },
                    "elements": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["frameId", "elements"]
            }
        },
        {
            "name": "canvas_replace_elements",
            "description": "Replace all child elements of a single Design Frame and render immediately without affecting other frames.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "frameId": { "type": "string" },
                    "elements": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["frameId", "elements"]
            }
        },
        {
            "name": "canvas_delete_frame",
            "description": "Delete a Design Frame from the canvas by frameId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "frameId": { "type": "string" }
                },
                "required": ["frameId"]
            }
        }
    ])
}

fn read_scene(dir: &Path) -> Value {
    let path = dir.join(DESIGN_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.get("frames").and_then(Value::as_array).is_some())
        .unwrap_or_else(|| json!({ "frames": [] }))
}

fn save_and_emit(app: &AppHandle, dir: &Path, scene: &Value) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(scene).map_err(|e| e.to_string())?;
    fs::write(dir.join(DESIGN_FILE), &text).map_err(|e| e.to_string())?;
    let _ = app.emit(
        "design-scene-updated",
        json!({ "dir": dir.to_string_lossy(), "scene": scene }),
    );
    Ok(())
}

fn find_frame_index(frames: &[Value], target: &str) -> Option<usize> {
    frames
        .iter()
        .position(|f| f.get("id").and_then(Value::as_str) == Some(target))
        .or_else(|| {
            frames
                .iter()
                .position(|f| f.get("name").and_then(Value::as_str) == Some(target))
        })
}

fn normalize_element(raw: &Value, idx: usize) -> Option<Value> {
    let obj = raw.as_object()?;
    let kind = obj.get("type").and_then(Value::as_str)?;
    if kind != "rect" && kind != "text" {
        return None;
    }
    let mut out = obj.clone();
    if !out.get("id").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
        out.insert("id".into(), Value::String(next_id(if kind == "rect" { "r" } else { "t" })));
    }
    if !out.get("name").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
        out.insert(
            "name".into(),
            Value::String(format!("{} {}", if kind == "rect" { "Kotak" } else { "Teks" }, idx + 1)),
        );
    }
    Some(Value::Object(out))
}

fn execute_tool(app: &AppHandle, dir: &Path, name: &str, args: &Value) -> Result<String, String> {
    let _guard = SCENE_LOCK.lock().map_err(|_| "Scene lock poisoned".to_string())?;
    let mut scene = read_scene(dir);
    let frames = scene
        .get_mut("frames")
        .and_then(Value::as_array_mut)
        .ok_or("Invalid scene frames")?;

    match name {
        "canvas_list_frames" => {
            let summary: Vec<Value> = frames
                .iter()
                .map(|f| {
                    json!({
                        "id": f.get("id").cloned().unwrap_or(Value::Null),
                        "name": f.get("name").cloned().unwrap_or(Value::Null),
                        "x": f.get("x").cloned().unwrap_or(json!(0)),
                        "y": f.get("y").cloned().unwrap_or(json!(0)),
                        "width": f.get("width").cloned().unwrap_or(json!(0)),
                        "height": f.get("height").cloned().unwrap_or(json!(0)),
                        "fill": f.get("fill").cloned().unwrap_or(json!("#ffffff")),
                        "childCount": f.get("children").and_then(Value::as_array).map_or(0, Vec::len),
                    })
                })
                .collect();
            serde_json::to_string(&summary).map_err(|e| e.to_string())
        }
        "canvas_get_frame" => {
            let target = args.get("frameId").and_then(Value::as_str).ok_or("Missing frameId")?;
            let idx = find_frame_index(frames, target).ok_or_else(|| format!("Frame not found: {target}"))?;
            serde_json::to_string(&frames[idx]).map_err(|e| e.to_string())
        }
        "canvas_create_frame" => {
            let name_str = args.get("name").and_then(Value::as_str).unwrap_or("Frame");
            let width = args.get("width").and_then(Value::as_f64).unwrap_or(1080.0);
            let height = args.get("height").and_then(Value::as_f64).unwrap_or(1080.0);
            let next_x = frames
                .iter()
                .filter_map(|f| {
                    let fx = f.get("x").and_then(Value::as_f64)?;
                    let fw = f.get("width").and_then(Value::as_f64)?;
                    Some(fx + fw + 60.0)
                })
                .fold(0.0_f64, f64::max);
            let x = args.get("x").and_then(Value::as_f64).unwrap_or(next_x);
            let y = args.get("y").and_then(Value::as_f64).unwrap_or(1060.0);
            let id = args
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| next_id("frame"));
            let children: Vec<Value> = args
                .get("children")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .enumerate()
                        .filter_map(|(i, el)| normalize_element(el, i))
                        .collect()
                })
                .unwrap_or_default();

            let frame = json!({
                "id": id,
                "type": "frame",
                "name": name_str,
                "x": x,
                "y": y,
                "width": width,
                "height": height,
                "fill": args.get("fill").and_then(Value::as_str).unwrap_or("#ffffff"),
                "stroke": args.get("stroke").and_then(Value::as_str).unwrap_or("#e4e4e7"),
                "radius": args.get("radius").and_then(Value::as_f64).unwrap_or(16.0),
                "children": children,
            });
            frames.push(frame.clone());
            save_and_emit(app, dir, &scene)?;
            Ok(format!("Created frame {} ({}×{})", id, width, height))
        }
        "canvas_update_frame" => {
            let target = args.get("frameId").and_then(Value::as_str).ok_or("Missing frameId")?;
            let idx = find_frame_index(frames, target).ok_or_else(|| format!("Frame not found: {target}"))?;
            let obj = frames[idx].as_object_mut().ok_or("Invalid frame object")?;
            for field in ["name", "fill", "stroke"] {
                if let Some(v) = args.get(field).and_then(Value::as_str) {
                    obj.insert(field.into(), Value::String(v.to_string()));
                }
            }
            for field in ["x", "y", "width", "height", "radius"] {
                if let Some(v) = args.get(field).and_then(Value::as_f64) {
                    obj.insert(field.into(), json!(v));
                }
            }
            save_and_emit(app, dir, &scene)?;
            Ok(format!("Updated frame {target}"))
        }
        "canvas_add_elements" => {
            let target = args.get("frameId").and_then(Value::as_str).ok_or("Missing frameId")?;
            let idx = find_frame_index(frames, target).ok_or_else(|| format!("Frame not found: {target}"))?;
            let incoming = args
                .get("elements")
                .and_then(Value::as_array)
                .ok_or("Missing elements array")?;
            let existing_len = frames[idx]
                .get("children")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            let normalized: Vec<Value> = incoming
                .iter()
                .enumerate()
                .filter_map(|(i, el)| normalize_element(el, existing_len + i))
                .collect();
            let count = normalized.len();
            if let Some(children) = frames[idx].get_mut("children").and_then(Value::as_array_mut) {
                children.extend(normalized);
            } else if let Some(obj) = frames[idx].as_object_mut() {
                obj.insert("children".into(), Value::Array(normalized));
            }
            save_and_emit(app, dir, &scene)?;
            Ok(format!("Added {count} elements to {target}"))
        }
        "canvas_replace_elements" => {
            let target = args.get("frameId").and_then(Value::as_str).ok_or("Missing frameId")?;
            let idx = find_frame_index(frames, target).ok_or_else(|| format!("Frame not found: {target}"))?;
            let incoming = args
                .get("elements")
                .and_then(Value::as_array)
                .ok_or("Missing elements array")?;
            let normalized: Vec<Value> = incoming
                .iter()
                .enumerate()
                .filter_map(|(i, el)| normalize_element(el, i))
                .collect();
            let count = normalized.len();
            if let Some(obj) = frames[idx].as_object_mut() {
                obj.insert("children".into(), Value::Array(normalized));
            }
            save_and_emit(app, dir, &scene)?;
            Ok(format!("Replaced {target} with {count} elements"))
        }
        "canvas_delete_frame" => {
            let target = args.get("frameId").and_then(Value::as_str).ok_or("Missing frameId")?;
            let idx = find_frame_index(frames, target).ok_or_else(|| format!("Frame not found: {target}"))?;
            frames.remove(idx);
            save_and_emit(app, dir, &scene)?;
            Ok(format!("Deleted frame {target}"))
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}
