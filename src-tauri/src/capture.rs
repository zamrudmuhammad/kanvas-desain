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
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView, WKWebViewConfiguration};
    use tauri::AppHandle;
    use tokio::sync::oneshot;

    /// Most pages kept loaded at once; the least recently used one goes first.
    const MAX_VIEWS: usize = 8;
    /// A page nobody asked about for this long is dropped.
    const IDLE: Duration = Duration::from_secs(90);
    /// What WebKit can composite in one layer, and what a snapshot may cost to hold.
    const MAX_EDGE: f64 = 8192.0;
    const MAX_PIXELS: f64 = 24_000_000.0;

    struct Entry {
        // Held so the view stays in a window (WebKit does not paint views without one).
        _window: Retained<NSWindow>,
        view: Retained<WKWebView>,
        signature: u64,
        used: Instant,
    }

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
        Entry { _window: window, view, signature: signature(html, width, height), used: Instant::now() }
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

    fn png_of(image: &NSImage) -> Result<Vec<u8>, String> {
        let tiff = image.TIFFRepresentation().ok_or("no tiff")?;
        let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("no bitmap rep")?;
        let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
            .ok_or("no png")?;
        Ok(png.to_vec())
    }

    pub async fn capture(
        app: AppHandle,
        key: String,
        html: String,
        width: f64,
        height: f64,
        scale: f64,
        rect: Option<[f64; 4]>,
    ) -> Result<Vec<u8>, String> {
        let _turn = BUSY.lock().await;
        ensure(&app, &key, html, width, height).await?;
        ready(&app, &key).await?;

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
                        Some(image) => png_of(image),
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
        png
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
) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "macos")]
    {
        let bytes = mac::capture(app, key, html, width, height, scale, rect).await?;
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, key, html, width, height, scale, rect);
        Err("page snapshots are only available on macOS".into())
    }
}
