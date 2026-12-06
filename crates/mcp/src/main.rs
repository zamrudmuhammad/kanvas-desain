//! Minimal MCP stdio server for Kanvas Desain.
//!
//! Speaks JSON-RPC 2.0 over stdin/stdout and forwards tool calls to the running
//! desktop app over a Unix socket. No state of its own.

use std::io::{BufRead, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;

use serde_json::{Value, json};

const PROTOCOL_VERSION: &str = "2024-11-05";

fn socket_path() -> PathBuf {
    if let Ok(path) = std::env::var("KANVAS_SOCKET") {
        return PathBuf::from(path);
    }
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("dev.kanvas.desktop")
        .join("kanvas.sock")
}

fn tools() -> Value {
    json!([
        {
            "name": "get_app_state",
            "description": "Read the open Kanvas document: name, path, pages and node counts.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "get_node",
            "description": "Read one node by id, optionally limited to a depth.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "depth": { "type": "integer", "minimum": 0, "maximum": 20 }
                },
                "required": ["id"]
            }
        },
        {
            "name": "execute",
            "description": "Apply a batch of document commands atomically and return created ids with names.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "commands": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["commands"]
            }
        },
        {
            "name": "save",
            "description": "Save the open document, optionally to a new path.",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" } }
            }
        }
    ])
}

fn call_tool(name: &str, arguments: &Value) -> Result<Value, String> {
    let socket = socket_path();
    let stream =
        UnixStream::connect(&socket).map_err(|error| format!("{}: {error}", socket.display()))?;
    let mut writer = stream.try_clone().map_err(|error| error.to_string())?;
    let request = json!({ "id": 1, "tool": name, "args": arguments });
    writer
        .write_all(format!("{request}\n").as_bytes())
        .map_err(|error| error.to_string())?;
    writer.flush().map_err(|error| error.to_string())?;

    let mut line = String::new();
    std::io::BufReader::new(stream)
        .read_line(&mut line)
        .map_err(|error| error.to_string())?;
    let response: Value = serde_json::from_str(&line).map_err(|error| error.to_string())?;
    if let Some(error) = response.get("error") {
        return Err(error["message"].as_str().unwrap_or("tool failed").into());
    }
    Ok(response["result"].clone())
}

fn content(value: &Value) -> Value {
    json!({
        "content": [{ "type": "text", "text": value.to_string() }],
        "isError": false
    })
}

fn error_content(message: &str) -> Value {
    json!({
        "content": [{ "type": "text", "text": message }],
        "isError": true
    })
}

fn handle(method: &str, params: &Value) -> Option<Value> {
    match method {
        "initialize" => Some(json!({
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "kanvas-desain", "version": env!("CARGO_PKG_VERSION") }
        })),
        "tools/list" => Some(json!({ "tools": tools() })),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
            Some(match call_tool(name, &arguments) {
                Ok(value) => content(&value),
                Err(message) => error_content(&message),
            })
        }
        "ping" => Some(json!({})),
        _ => None,
    }
}

fn main() {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(request) => request,
            Err(_) => continue,
        };
        let id = request.get("id").cloned();
        let method = request["method"].as_str().unwrap_or_default();
        if id.is_none() {
            continue;
        }
        let response = match handle(method, &request["params"]) {
            Some(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            None => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("method not found: {method}") }
            }),
        };
        if writeln!(stdout, "{response}").is_err() {
            break;
        }
        if stdout.flush().is_err() {
            break;
        }
    }
}
