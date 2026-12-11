//! Snapshots of HTML pages, taken by a WKWebView that no one sees.
//!
//! The Design canvas does not run pages: it draws pictures of them (the way brijr/gui does with Electron's `capturePage`).
//! Each page is loaded once into an off-screen web view, which keeps its place so that zooming in can ask the same view for
//! a closer picture of just the part on screen (a "sharp tile") without loading the page again.

#[cfg(target_os = "macos")]
mod mac {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::hash::{Hash, Hasher};
    use std::time::{Duration, Instant};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSBackingStoreType, NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSWindow, NSWindowCollectionBehavior,
        NSWindowStyleMask,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSDictionary, NSError, NSNumber, NSString};
    use objc2_app_kit::NSImageCompressionFactor;
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView, WKWebViewConfiguration};
    use tauri::AppHandle;
    use tokio::sync::oneshot;

    /// Most pages kept loaded at once; the least recently used one goes first.
    const MAX_VIEWS: usize = 8;
    /// A page nobody asked about for this long is dropped.
    const IDLE: Duration = Duration::from_secs(30);
    /// What WebKit can composite in one layer, and what a snapshot may cost to hold.
    const MAX_EDGE: f64 = 8192.0;
    const MAX_PIXELS: f64 = 24_000_000.0;

    struct Entry {
        // Held so the view stays in a window (WebKit does not paint views without one).
        _window: Retained<NSWindow>,
        view: Retained<WKWebView>,
        signature: u64,
        used: Instant,
        /// Animations stopped: done once, before the first photograph, so every photograph shows the same moment.
        frozen: bool,
        /// Loaded and settled: later photographs of the same view skip the wait.
        ready: bool,
    }

    /// Settles everything that moves in the page: CSS and Web animations (finished, or back to rest), SVG animation, media, and the animation-frame loop.
    const FREEZE: &str = r#"(function () {
  try {
    var style = document.createElement('style');
    style.textContent = '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}';
    (document.head || document.documentElement).appendChild(style);
    // An entrance (a fade-up that starts at opacity 0) is photographed where it ends, not wherever it happens to be when the page
    // has loaded; an endless one goes back to its resting style, so the same page always gives the same picture.
    document.getAnimations().forEach(function (a) {
      try {
        var timing = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
        if (timing && timing.endTime === Infinity) a.cancel(); else a.finish();
      } catch (e) { try { a.cancel(); } catch (e2) {} }
    });
    document.querySelectorAll('svg').forEach(function (s) { try { s.pauseAnimations && s.pauseAnimations(); } catch (e) {} });
    document.querySelectorAll('video,audio').forEach(function (m) { try { m.pause(); } catch (e) {} });
    window.requestAnimationFrame = function () { return 0; };
  } catch (e) {}
  return 'frozen';
})()"#;

    impl Drop for Entry {
        /// A window that is only released stays on AppKit's list, so it has to be closed.
        fn drop(&mut self) {
            unsafe { self.view.stopLoading() };
            self._window.close();
        }
    }

    thread_local! {
        static VIEWS: RefCell<HashMap<String, Entry>> = RefCell::new(HashMap::new());
    }

    static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    fn signature(html: &str, width: f64, height: f64) -> u64 {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        html.hash(&mut hasher);
        width.to_bits().hash(&mut hasher);
        height.to_bits().hash(&mut hasher);
        hasher.finish()
    }

    /// Runs `work` on the main thread and waits for what it sends back.
    async fn on_main<T: Send + 'static>(
        app: &AppHandle,
        work: impl FnOnce(MainThreadMarker, oneshot::Sender<T>) + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = oneshot::channel();
        app.run_on_main_thread(move || {
            let mtm = MainThreadMarker::new().expect("main thread");
            work(mtm, tx);
        })
        .map_err(|e| e.to_string())?;
        rx.await.map_err(|_| "capture cancelled".to_string())
    }

    fn make_view(mtm: MainThreadMarker, html: &str, width: f64, height: f64) -> Entry {
        let frame = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(width, height));
        let config = unsafe { WKWebViewConfiguration::new(mtm) };
        let view = unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), frame, &config) };
        let window = unsafe {
            NSWindow::initWithContentRect_styleMask_backing_defer(
                NSWindow::alloc(mtm),
                frame,
                NSWindowStyleMask::Borderless,
                NSBackingStoreType::Buffered,
                false,
            )
        };
        unsafe { window.setReleasedWhenClosed(false) };
        window.setContentView(Some(&view));
        window.setIgnoresMouseEvents(true);
        window.setAlphaValue(0.0);
        window.setHasShadow(false);
        window.setExcludedFromWindowsMenu(true);
        window.setCollectionBehavior(
            NSWindowCollectionBehavior::Transient | NSWindowCollectionBehavior::IgnoresCycle | NSWindowCollectionBehavior::Stationary,
        );
        window.orderBack(None);
        let source = NSString::from_str(html);
        unsafe { view.loadHTMLString_baseURL(&source, None) };
        Entry { _window: window, view, signature: signature(html, width, height), used: Instant::now(), frozen: false, ready: false }
    }

    fn eval_string(view: &WKWebView, js: &str, tx: oneshot::Sender<Option<String>>) {
        let slot = RefCell::new(Some(tx));
        let block = RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
            let text = unsafe { value.as_ref() }
                .and_then(|object| object.downcast_ref::<NSString>())
                .map(|string| string.to_string());
            if let Some(tx) = slot.borrow_mut().take() {
                let _ = tx.send(text);
            }
        });
        unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str(js), Some(&block)) };
    }

    /// Opens (or reuses) the page's view and says whether it is the same page as before.
    async fn ensure(app: &AppHandle, key: &str, html: String, width: f64, height: f64) -> Result<(), String> {
        let key = key.to_string();
        on_main(app, move |mtm, tx| {
            let wanted = signature(&html, width, height);
            VIEWS.with(|views| {
                let mut views = views.borrow_mut();
                let now = Instant::now();
                views.retain(|_, entry| now.duration_since(entry.used) < IDLE);
                let same = views.get(&key).is_some_and(|entry| entry.signature == wanted);
                if !same {
                    views.remove(&key);
                    if views.len() >= MAX_VIEWS {
                        if let Some(oldest) = views.iter().min_by_key(|(_, entry)| entry.used).map(|(k, _)| k.clone()) {
                            views.remove(&oldest);
                        }
                    }
                    views.insert(key.clone(), make_view(mtm, &html, width, height));
                }
                if let Some(entry) = views.get_mut(&key) {
                    entry.used = now;
                }
            });
            let _ = tx.send(());
        })
        .await
    }

    /// Waits until the page has loaded and its fonts have settled. Web fonts are asked for after the first layout, so one
    /// "ready" answer is not enough: it has to hold for a few checks in a row.
    async fn ready(app: &AppHandle, key: &str) -> Result<(), String> {
        const STEADY: u32 = 4;
        let known = {
            let key_owned = key.to_string();
            on_main(app, move |_mtm, tx| {
                let _ = tx.send(VIEWS.with(|views| views.borrow().get(&key_owned).is_some_and(|entry| entry.ready)));
            })
            .await?
        };
        if known {
            return Ok(());
        }
        let started = Instant::now();
        let mut steady = 0;
        loop {
            let key_owned = key.to_string();
            let state = on_main(app, move |_mtm, tx| {
                VIEWS.with(|views| match views.borrow().get(&key_owned) {
                    Some(entry) => eval_string(
                        &entry.view,
                        "document.readyState === 'complete' && (!document.fonts || document.fonts.status === 'loaded') ? 'ready' : 'wait'",
                        tx,
                    ),
                    None => {
                        let _ = tx.send(None);
                    }
                });
            })
            .await?;
            if state.as_deref() == Some("ready") {
                steady += 1;
                if steady >= STEADY {
                    freeze(app, key).await?;
                    let key_owned = key.to_string();
                    on_main(app, move |_mtm, tx| {
                        VIEWS.with(|views| {
                            if let Some(entry) = views.borrow_mut().get_mut(&key_owned) {
                                entry.ready = true;
                            }
                        });
                        let _ = tx.send(());
                    })
                    .await?;
                    return Ok(());
                }
            } else {
                steady = 0;
            }
            if started.elapsed() > Duration::from_secs(12) {
                return Err("page did not finish loading".into());
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    }

    /// Freezes the page's motion once, then lets the style change settle.
    async fn freeze(app: &AppHandle, key: &str) -> Result<(), String> {
        let key_owned = key.to_string();
        let did = on_main(app, move |_mtm, tx| {
            VIEWS.with(|views| {
                let mut views = views.borrow_mut();
                match views.get_mut(&key_owned) {
                    Some(entry) if !entry.frozen => {
                        entry.frozen = true;
                        let (inner_tx, _rx) = oneshot::channel();
                        eval_string(&entry.view, FREEZE, inner_tx);
                        let _ = tx.send(true);
                    }
                    _ => {
                        let _ = tx.send(false);
                    }
                }
            });
        })
        .await?;
        if did {
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        Ok(())
    }

    /// Puts the page's window on screen (invisibly) or takes it off. A window that is off screen is not painted, so a page
    /// that nobody is photographing costs nothing. Returns true when the window had to be brought back.
    async fn set_visible(app: &AppHandle, key: &str, visible: bool) -> Result<bool, String> {
        let key_owned = key.to_string();
        on_main(app, move |_mtm, tx| {
            let brought = VIEWS.with(|views| match views.borrow().get(&key_owned) {
                Some(entry) => {
                    let was = entry._window.isVisible();
                    if visible {
                        entry._window.orderBack(None);
                    } else {
                        entry._window.orderOut(None);
                    }
                    visible && !was
                }
                None => false,
            });
            let _ = tx.send(brought);
        })
        .await
    }

    /// PNG, or JPEG when `quality` (0..1) is given: a baked detail tile is a quarter of the size as a JPEG.
    fn encode_of(image: &NSImage, quality: Option<f64>) -> Result<Vec<u8>, String> {
        let tiff = image.TIFFRepresentation().ok_or("no tiff")?;
        let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("no bitmap rep")?;
        let data = unsafe {
            match quality {
                Some(q) => {
                    let factor = NSNumber::new_f64(q);
                    let props: Retained<NSDictionary<objc2_foundation::NSString, AnyObject>> =
                        NSDictionary::from_slices(&[NSImageCompressionFactor], &[&*factor as &AnyObject]);
                    rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &props)
                }
                None => rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()),
            }
        }
        .ok_or("no encoded image")?;
        Ok(data.to_vec())
    }

    pub async fn capture(
        app: AppHandle,
        key: String,
        html: String,
        width: f64,
        height: f64,
        scale: f64,
        rect: Option<[f64; 4]>,
        quality: Option<f64>,
    ) -> Result<Vec<u8>, String> {
        let _turn = BUSY.lock().await;
        ensure(&app, &key, html, width, height).await?;
        ready(&app, &key).await?;
        if set_visible(&app, &key, true).await? {
            // Painting starts again when the window returns; give it a moment before the photograph.
            tokio::time::sleep(Duration::from_millis(180)).await;
        }

        let [x, y, w, h] = rect.unwrap_or([0.0, 0.0, width, height]);
        let mut scale = scale.max(0.1);
        scale = scale.min(MAX_EDGE / w.max(1.0)).min(MAX_EDGE / h.max(1.0));
        scale = scale.min((MAX_PIXELS / (w * h).max(1.0)).sqrt());
        let key_owned = key.clone();
        let png = on_main(&app, move |mtm, tx| {
            let _ = mtm;
            VIEWS.with(|views| {
                let views = views.borrow();
                let Some(entry) = views.get(&key_owned) else {
                    let _ = tx.send(Err("page is gone".into()));
                    return;
                };
                // The image is as many points wide as asked and comes back at the screen's pixel density, so ask for
                // fewer points where the screen has more pixels per point.
                let density = entry._window.backingScaleFactor().max(1.0);
                let config = unsafe { WKSnapshotConfiguration::new(mtm) };
                unsafe {
                    config.setRect(CGRect::new(CGPoint::new(x, y), CGSize::new(w, h)));
                    config.setSnapshotWidth(Some(&NSNumber::new_f64(w * scale / density)));
                    config.setAfterScreenUpdates(true);
                }
                let slot = RefCell::new(Some(tx));
                let block = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
                    let bytes = match unsafe { image.as_ref() } {
                        Some(image) => encode_of(image, quality),
                        None => Err(unsafe { _error.as_ref() }
                            .map(|e| e.localizedDescription().to_string())
                            .unwrap_or_else(|| "no image".into())),
                    };
                    if let Some(tx) = slot.borrow_mut().take() {
                        let _ = tx.send(bytes);
                    }
                });
                unsafe { entry.view.takeSnapshotWithConfiguration_completionHandler(Some(&config), &block) };
            });
        })
        .await?;
        // The window stays on (invisibly) a moment, so a run of photographs of one page does not take it off and on each time.
        touch(&app, &key);
        hide_later(&app, &key);
        sweep_later(&app);
        png
    }

    fn touch(app: &AppHandle, key: &str) {
        let key = key.to_string();
        let _ = app.run_on_main_thread(move || {
            VIEWS.with(|views| {
                if let Some(entry) = views.borrow_mut().get_mut(&key) {
                    entry.used = Instant::now();
                }
            });
        });
    }

    /// Takes the window off screen once nobody has asked for a photograph of it for a moment.
    fn hide_later(app: &AppHandle, key: &str) {
        let app = app.clone();
        let key = key.to_string();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            let _ = app.run_on_main_thread(move || {
                VIEWS.with(|views| {
                    if let Some(entry) = views.borrow_mut().get_mut(&key) {
                        if entry.used.elapsed() >= Duration::from_millis(1400) {
                            entry._window.orderOut(None);
                        }
                    }
                });
            });
        });
    }

    /// Drops pages nobody has asked about for a while, even when no new photograph comes along to trigger it.
    fn sweep_later(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(IDLE + Duration::from_secs(1)).await;
            let _ = app.run_on_main_thread(|| {
                VIEWS.with(|views| {
                    let now = Instant::now();
                    views.borrow_mut().retain(|_, entry| now.duration_since(entry.used) < IDLE);
                });
            });
        });
    }
}

#[tauri::command]
pub async fn page_capture(
    app: tauri::AppHandle,
    key: String,
    html: String,
    width: f64,
    height: f64,
    scale: f64,
    rect: Option<[f64; 4]>,
    quality: Option<f64>,
) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "macos")]
    {
        let bytes = mac::capture(app, key, html, width, height, scale, rect, quality).await?;
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, key, html, width, height, scale, rect, quality);
        Err("page snapshots are only available on macOS".into())
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Disk cache of baked pages. Content-addressed (the name carries a hash of the page), so an unchanged page is never
// photographed twice; bounded, so it never grows past what `page_cache_prune` is given.

fn cache_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("pages");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn safe_name(name: &str) -> Result<&str, String> {
    if !name.is_empty() && name.len() < 160 && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) && !name.starts_with('.') {
        Ok(name)
    } else {
        Err("bad cache name".into())
    }
}

/// The cached bytes, or an empty response when there are none. Reading counts as use (it freshens the file for pruning).
#[tauri::command]
pub fn page_cache_get(app: tauri::AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    let path = cache_dir(&app)?.join(safe_name(&name)?);
    match std::fs::read(&path) {
        Ok(bytes) => {
            if let Ok(file) = std::fs::OpenOptions::new().write(true).open(&path) {
                let _ = file.set_modified(std::time::SystemTime::now());
            }
            Ok(tauri::ipc::Response::new(bytes))
        }
        Err(_) => Ok(tauri::ipc::Response::new(Vec::<u8>::new())),
    }
}

/// Stores the request body under the name in the `x-name` header, atomically.
#[tauri::command]
pub fn page_cache_put(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).ok_or("no name")?.to_string();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected raw bytes".into()) };
    let dir = cache_dir(&app)?;
    let path = dir.join(safe_name(&name)?);
    let temp = dir.join(format!(".{name}.tmp"));
    std::fs::write(&temp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, &path).map_err(|e| e.to_string())
}

/// A page's whole-page picture and its thumbnail are what everything else is rebuilt from, so a page's budget never removes them.
fn is_anchor(name: &str) -> bool {
    name.ends_with("-p.png") || name.ends_with("-t.jpg")
}

/// The part of a cache name that identifies one version of a page (`v2-` and 32 hex digits).
fn version_of(name: &str) -> &str {
    name.get(..35).unwrap_or(name)
}

/// Keeps the cache within bounds, least recently used first:
/// - no one version of a page keeps more than `page_bytes` (its detail tiles and small-scale pictures go first; they are photographed
///   again when they are needed, the whole-page picture and the thumbnail stay), so one very long page cannot take the cache over;
/// - the whole cache keeps at most `max_bytes`.
/// Returns what is left.
#[tauri::command]
pub fn page_cache_prune(app: tauri::AppHandle, max_bytes: u64, page_bytes: Option<u64>, keep_prefix: Option<String>) -> Result<u64, String> {
    let dir = cache_dir(&app)?;
    let mut files: Vec<(std::time::SystemTime, u64, std::path::PathBuf)> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            meta.is_file().then(|| (meta.modified().unwrap_or(std::time::UNIX_EPOCH), meta.len(), entry.path()))
        })
        .collect();
    // Files made by an older way of photographing (another version prefix) are of no use: they go first.
    if let Some(prefix) = keep_prefix.as_deref() {
        files.retain(|(_, _, path)| {
            let current = path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(prefix));
            current || std::fs::remove_file(path).is_err()
        });
    }
    files.sort_by_key(|f| f.0);
    let name_of = |path: &std::path::Path| path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();

    if let Some(limit) = page_bytes {
        let mut per_version: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
        for (_, size, path) in &files {
            *per_version.entry(version_of(&name_of(path)).to_string()).or_default() += size;
        }
        files.retain(|(_, size, path)| {
            let name = name_of(path);
            let version = version_of(&name).to_string();
            let over = per_version.get(&version).copied().unwrap_or(0) > limit;
            if over && !is_anchor(&name) && std::fs::remove_file(path).is_ok() {
                if let Some(total) = per_version.get_mut(&version) {
                    *total = total.saturating_sub(*size);
                }
                return false;
            }
            true
        });
    }

    let mut total: u64 = files.iter().map(|f| f.1).sum();
    for (_, size, path) in files {
        if total <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(size);
        }
    }
    Ok(total)
}

/// Deletes everything cached for the given versions of pages (the page was edited, so they are of no use any more).
#[tauri::command]
pub fn page_cache_forget(app: tauri::AppHandle, versions: Vec<String>) -> Result<(), String> {
    let dir = cache_dir(&app)?;
    let wanted: std::collections::HashSet<String> = versions
        .into_iter()
        .filter(|v| v.len() == 35 && safe_name(v).is_ok())
        .collect();
    if wanted.is_empty() {
        return Ok(());
    }
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().to_string();
        if wanted.contains(version_of(&name)) && name.as_bytes().get(35) == Some(&b'-') {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    Ok(())
}
