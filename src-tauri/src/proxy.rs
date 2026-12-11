use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

#[derive(Default)]
pub struct ProxyState {
    origins: Mutex<HashMap<String, u16>>,
    client: reqwest::Client,
}

const ANNOTATE_BRIDGE_SCRIPT: &str = r##"<script>
(() => {
  if (window.self === window.top) return;
  if (window.__kanvasAnnotateBridge) return;
  window.__kanvasAnnotateBridge = true;

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id) return tag + "#" + el.id;
    const cls = Array.from(el.classList || []).filter(Boolean).slice(0, 2);
    return cls.length > 0 ? tag + "." + cls.join(".") : tag;
  }

  // Pause/resume handler: the app pauses frames on the Design canvas and while its window is unfocused.
  let paused = false;
  let styleEl = null;
  let heldAnimations = [];
  let heldMedia = [];
  let heldFrames = [];
  let fakeId = 1000000000;
  const nativeRaf = window.requestAnimationFrame && window.requestAnimationFrame.bind(window);
  const nativeCancelRaf = window.cancelAnimationFrame && window.cancelAnimationFrame.bind(window);
  if (nativeRaf) {
    window.requestAnimationFrame = (cb) => {
      if (!paused) return nativeRaf(cb);
      heldFrames.push({ id: ++fakeId, cb });
      return fakeId;
    };
    window.cancelAnimationFrame = (id) => {
      heldFrames = heldFrames.filter((f) => f.id !== id);
      if (nativeCancelRaf) nativeCancelRaf(id);
    };
  }
  function setPaused(next) {
    if (next === paused) return;
    paused = next;
    if (next) {
      styleEl = document.createElement("style");
      styleEl.textContent = "*, *::before, *::after { animation-play-state: paused !important; }";
      (document.head || document.documentElement).appendChild(styleEl);
      if (document.getAnimations) {
        document.getAnimations().forEach((a) => {
          const css = (window.CSSAnimation && a instanceof CSSAnimation) || (window.CSSTransition && a instanceof CSSTransition);
          if (!css && a.playState === "running") { a.pause(); heldAnimations.push(a); }
        });
      }
      document.querySelectorAll("video, audio").forEach((m) => {
        if (!m.paused) { m.pause(); heldMedia.push(m); }
      });
    } else {
      if (styleEl) { styleEl.remove(); styleEl = null; }
      heldAnimations.forEach((a) => { try { a.play(); } catch (e) {} });
      heldMedia.forEach((m) => { try { m.play(); } catch (e) {} });
      heldAnimations = [];
      heldMedia = [];
      const queued = heldFrames;
      heldFrames = [];
      queued.forEach((f) => nativeRaf(f.cb));
    }
  }
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (data && data.__agenera_motion === true) setPaused(!!data.paused);
  });

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.type !== "kanvas-annotate-query") return;
    const list = document.elementsFromPoint(data.x, data.y);
    const el =
      list.find((item) => item !== document.documentElement && item !== document.body) ||
      list.find((item) => item !== document.documentElement);
    if (!el) return;
    const r = el.getBoundingClientRect();
    window.parent.postMessage(
      {
        type: "kanvas-annotate-hit",
        id: data.id,
        select: Boolean(data.select),
        clientX: data.clientX,
        clientY: data.clientY,
        label: describe(el),
        rect: {
          x: r.left,
          y: r.top,
          width: Math.max(8, r.width),
          height: Math.max(8, r.height),
        },
      },
      "*",
    );
  });
})();
</script>"##;

fn inject_bridge(html: &str) -> String {
    let script = ANNOTATE_BRIDGE_SCRIPT;
    let lower = html.to_ascii_lowercase();
    let pos = lower.rfind("</body>").or_else(|| lower.rfind("</head>"));
    match pos {
        Some(pos) => {
            let mut out = String::with_capacity(html.len() + script.len());
            out.push_str(&html[..pos]);
            out.push_str(&script);
            out.push_str(&html[pos..]);
            out
        }
        None => format!("{html}{script}"),
    }
}

fn should_strip_header(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "x-frame-options"
            | "content-security-policy"
            | "content-security-policy-report-only"
            | "content-length"
            | "transfer-encoding"
            | "content-encoding"
            | "connection"
            | "keep-alive"
    )
}

async fn read_http_request(stream: &mut TcpStream) -> Result<(String, String, Vec<(String, String)>, Vec<u8>), ()> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut tmp).await.map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Err(());
        }
    }

    let head_str = String::from_utf8_lossy(&buf[..header_end - 4]);
    let mut lines = head_str.split("\r\n");
    let req_line = lines.next().ok_or(())?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next().ok_or(())?.to_string();
    let path = parts.next().unwrap_or("/").to_string();

    let mut headers = Vec::new();
    let mut content_length = 0usize;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_string();
            let val = v.trim().to_string();
            if key.eq_ignore_ascii_case("content-length") {
                content_length = val.parse().unwrap_or(0);
            }
            headers.push((key, val));
        }
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        let n = stream.read(&mut tmp).await.map_err(|_| ())?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(content_length);

    Ok((method, path, headers, body))
}

async fn handle_conn(mut stream: TcpStream, origin: Arc<String>, client: reqwest::Client) {
    let Ok((method_str, path, req_headers, req_body)) = read_http_request(&mut stream).await else {
        return;
    };

    let target_url = format!("{origin}{path}");
    let Ok(method) = reqwest::Method::from_bytes(method_str.as_bytes()) else {
        return;
    };

    let mut builder = client.request(method, &target_url);
    for (k, v) in &req_headers {
        let lower = k.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "host" | "connection" | "content-length" | "accept-encoding" | "origin" | "referer"
        ) {
            continue;
        }
        builder = builder.header(k.as_str(), v.as_str());
    }
    if !req_body.is_empty() {
        builder = builder.body(req_body);
    }

    let resp = match builder.send().await {
        Ok(r) => r,
        Err(err) => {
            let msg = format!("Proxy error: {err}");
            let out = format!(
                "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{msg}",
                msg.len()
            );
            let _ = stream.write_all(out.as_bytes()).await;
            return;
        }
    };

    let status = resp.status();
    let resp_headers = resp.headers().clone();
    let content_type = resp_headers
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let raw_bytes = match resp.bytes().await {
        Ok(b) => b.to_vec(),
        Err(_) => return,
    };

    let body = if content_type.contains("text/html") {
        let html = String::from_utf8_lossy(&raw_bytes);
        inject_bridge(&html).into_bytes()
    } else {
        raw_bytes
    };

    let mut head = format!(
        "HTTP/1.1 {} {}\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("OK")
    );
    for (k, v) in resp_headers.iter() {
        let name = k.as_str();
        if should_strip_header(name) {
            continue;
        }
        if let Ok(val) = v.to_str() {
            head.push_str(&format!("{name}: {val}\r\n"));
        }
    }
    head.push_str(&format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()));

    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(&body).await;
}

#[tauri::command]
pub async fn proxy_url(
    state: tauri::State<'_, ProxyState>,
    url: String,
) -> Result<String, String> {
    let parsed = tauri::Url::parse(&url).map_err(|err| format!("URL tidak valid: {err}"))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Ok(url);
    }
    let Some(host) = parsed.host_str() else {
        return Ok(url);
    };
    let origin = match parsed.port() {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    };

    let existing_port = {
        let guard = state.origins.lock().map_err(|err| err.to_string())?;
        guard.get(&origin).copied()
    };

    let port = if let Some(port) = existing_port {
        port
    } else {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|err| format!("Gagal bind proxy: {err}"))?;
        let port = listener
            .local_addr()
            .map_err(|err| err.to_string())?
            .port();
        let origin_arc = Arc::new(origin.clone());
        let client = state.client.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let origin_clone = origin_arc.clone();
                let client_clone = client.clone();
                tauri::async_runtime::spawn(handle_conn(stream, origin_clone, client_clone));
            }
        });
        let mut guard = state.origins.lock().map_err(|err| err.to_string())?;
        *guard.entry(origin).or_insert(port)
    };

    let mut path = parsed.path().to_string();
    if path.is_empty() {
        path = "/".to_string();
    }
    if let Some(q) = parsed.query() {
        path.push('?');
        path.push_str(q);
    }
    Ok(format!("http://127.0.0.1:{port}{path}"))
}
