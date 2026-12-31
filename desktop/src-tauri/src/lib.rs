//! Tools Master 桌面壳：负责窗口、导航和正式版更新；前端不用 Tauri JS API（见 desktop/AGENTS.md）。
//!
//! 导航策略（方案第六节）：
//! - 外部 http(s) 链接：交给系统浏览器打开，应用内不跳转；
//! - 同源页面新开窗口（如录屏页的 `window.open("/tool/video-transcoder")`）：另开一个应用窗口；
//! - 本地文件（`file:`）：一律拒绝，文件误拖到页面上时窗口不会被导航走；
//! - 其余新窗口（如 Markdown 导出 PDF 用的 `about:blank`）：放行，交给 WebView2 默认处理。
//!
//! 注意 wry 在没设 new-window 回调时会拒绝一切 `window.open`，所以这个回调不能省。
//! 拖放交给 WebView2 自己处理（方案第六节「拖放」），Tauri 的原生拖放开着时页面收不到任何拖放事件。
//!
//! 下载（方案第六节「下载」）：文件照旧存进「下载」文件夹，同名不覆盖；保存完成后壳往页面里注入一条提示，
//! 写明文件名和所在文件夹，提示上的「打开文件夹」经 `window.open(REVEAL_PATH?id=…)` 回到壳里定位文件。

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};

use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Runtime, Url, Webview, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

mod system_fonts;
#[cfg(all(windows, feature = "github-updater", not(feature = "verify-cdp")))]
mod updater;

/// 新开应用窗口的序号，用来生成不重复的窗口 label
static WINDOW_SEQ: AtomicUsize = AtomicUsize::new(0);

/// 下载提示上「打开文件夹」请求的同源路径（`?id=` 是 SAVED_FILES 里的序号）。
/// 走 `window.open` 而不是 IPC：前端没有任何 IPC 权限，new-window 回调本来就在壳里。
const REVEAL_PATH: &str = "/__desktop/reveal-download";

/// 本次运行里保存成功的文件。页面只拿得到序号，没法让壳去定位任意路径
static SAVED_FILES: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// 目标位置已有同名文件时，改成「名称 (1).扩展名」这样的新名字，不覆盖用户已有的文件
fn avoid_overwrite(destination: &mut PathBuf) {
    if destination.as_os_str().is_empty() || !destination.exists() {
        return;
    }
    let stem = destination
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = destination
        .extension()
        .map(|ext| format!(".{}", ext.to_string_lossy()))
        .unwrap_or_default();
    for n in 1..10_000 {
        let candidate = destination.with_file_name(format!("{stem} ({n}){ext}"));
        if !candidate.exists() {
            *destination = candidate;
            return;
        }
    }
}

/// 下载结束后通知页面（DesktopBridge 的 `__tmDesktopDownload`）弹出提示。
/// 页面没装好这个函数时（比如加载失败）什么也不做，文件照样已经存好了
fn notify_download<R: Runtime>(webview: &Webview<R>, path: Option<PathBuf>, success: bool) {
    let payload = match path.filter(|_| success) {
        Some(path) => {
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            let folder = path
                .parent()
                .map(|folder| folder.to_string_lossy().into_owned())
                .unwrap_or_default();
            let id = {
                let mut files = SAVED_FILES.lock().unwrap_or_else(PoisonError::into_inner);
                files.push(path);
                files.len() - 1
            };
            serde_json::json!({ "ok": true, "id": id, "name": name, "folder": folder, "reveal": REVEAL_PATH })
        }
        None => serde_json::json!({ "ok": false }),
    };
    let script = format!("window.__tmDesktopDownload && window.__tmDesktopDownload({payload})");
    if let Err(error) = webview.eval(script) {
        eprintln!("下载完成提示注入失败：{error}");
    }
}

/// 在资源管理器里定位下载好的文件；文件已被移走时退而打开它原来所在的文件夹
fn reveal_download(app: &AppHandle, url: &Url) {
    let path = url
        .query_pairs()
        .find(|(key, _)| key == "id")
        .and_then(|(_, id)| id.parse::<usize>().ok())
        .and_then(|id| {
            SAVED_FILES
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .get(id)
                .cloned()
        });
    let Some(path) = path else {
        return;
    };
    let app = app.clone();
    // 资源管理器的调用可能要等一会儿，别卡住 webview 的事件回调
    std::thread::spawn(move || {
        let result = if path.exists() {
            app.opener().reveal_item_in_dir(&path)
        } else if let Some(folder) = path.parent().filter(|folder| folder.exists()) {
            app.opener()
                .open_path(folder.to_string_lossy(), None::<&str>)
        } else {
            return;
        };
        if let Err(error) = result {
            eprintln!("打开 {} 所在文件夹失败：{error}", path.display());
        }
    });
}

/// 应用自身页面。打包后 Windows 上是 http://tauri.localhost，macOS / Linux 上是 tauri://localhost；
/// `tauri dev` 下前端由 CLI 内置的静态服务器托管（没配 devUrl 时它自己起一个，地址注入到 devUrl），
/// 它的 origin 也算应用自身，否则开发时主窗口一加载就被当成外链拦掉。
fn is_app_url(app: &AppHandle, url: &Url) -> bool {
    let bundled = match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    };
    bundled
        || (cfg!(dev)
            && app
                .config()
                .build
                .dev_url
                .as_ref()
                .is_some_and(|dev_url| dev_url.origin() == url.origin()))
}

fn is_external_web_url(app: &AppHandle, url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && !is_app_url(app, url)
}

fn open_in_browser(app: &AppHandle, url: &Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("用系统浏览器打开 {url} 失败：{error}");
    }
}

/// 验收构建（feature `verify-cdp`）的 WebView2 启动参数：wry 的默认参数，外加远程调试端口与关掉后台节流
/// （验收时窗口在断开的远程会话里，会被当成不可见）。设了这个就会替换掉 wry 的默认值，所以默认值要一起带上。
/// 同一个 WebView2 环境里所有窗口的参数必须一致，所以每个窗口都用这一份。
#[cfg(all(windows, feature = "verify-cdp"))]
const VERIFY_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --autoplay-policy=no-user-gesture-required --remote-debugging-port=9222 \
    --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling";

/// 建一个应用窗口，所有窗口共用同一套导航策略
fn build_window(app: &AppHandle, label: &str, url: WebviewUrl) -> tauri::Result<()> {
    let navigation_app = app.clone();
    let new_window_app = app.clone();
    let builder = WebviewWindowBuilder::new(app, label, url);
    #[cfg(all(windows, feature = "verify-cdp"))]
    let builder = builder.additional_browser_args(VERIFY_BROWSER_ARGS);
    builder
        .title("Tools Master")
        .inner_size(1280.0, 820.0)
        .min_inner_size(360.0, 480.0)
        .center()
        // Tauri 默认的原生拖放会对 WebView2 关掉外部拖入、换上自己的 IDropTarget，文件只变成 Rust 侧事件，
        // 前端不接这些事件，页面又收不到 drop，各工具的拖放区就全都拖不进文件
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            // 文件拖到没有拖放区的地方时，WebView2 默认把整个窗口导航过去，应用又没有后退按钮。
            // 前端的拖放守卫（DesktopBridge）已经拦了，这里兜底；应用自己从不导航到本地文件
            if url.scheme() == "file" {
                return false;
            }
            if is_external_web_url(&navigation_app, url) {
                open_in_browser(&navigation_app, url);
                return false;
            }
            true
        })
        .on_new_window(move |url, _features| {
            if is_external_web_url(&new_window_app, &url) {
                open_in_browser(&new_window_app, &url);
                NewWindowResponse::Deny
            } else if is_app_url(&new_window_app, &url) {
                if url.path() == REVEAL_PATH {
                    reveal_download(&new_window_app, &url);
                } else {
                    open_app_window(&new_window_app, &url);
                }
                NewWindowResponse::Deny
            } else {
                NewWindowResponse::Allow
            }
        })
        // 接管下载后 WebView2 不再显示它自己的下载浮窗（wry 会把下载标为已处理），提示改由页面弹出
        .on_download(|webview, event| {
            match event {
                DownloadEvent::Requested { destination, .. } => avoid_overwrite(destination),
                DownloadEvent::Finished { path, success, .. } => {
                    notify_download(&webview, path, success)
                }
                _ => {}
            }
            true
        })
        .build()?;
    Ok(())
}

/// 同源页面另开一个应用窗口。
///
/// WebView2 默认弹出的窗口不走 Tauri 的资源处理，页面会打不开，所以拒绝原请求、自己建窗口。
/// 调用方（录屏页）带了 noopener，本来就不需要拿回窗口句柄。
fn open_app_window(app: &AppHandle, url: &Url) {
    let mut path = url.path().trim_start_matches('/').to_string();
    if let Some(query) = url.query() {
        path.push('?');
        path.push_str(query);
    }
    if let Some(fragment) = url.fragment() {
        path.push('#');
        path.push_str(fragment);
    }
    let label = format!("window-{}", WINDOW_SEQ.fetch_add(1, Ordering::Relaxed) + 1);
    let app = app.clone();
    // 在别的线程里建窗口：在 webview 的事件回调里同步建 webview 可能死锁（见 WebviewBuilder::new 的文档）
    std::thread::spawn(move || {
        if let Err(error) = build_window(&app, &label, WebviewUrl::App(path.into())) {
            eprintln!("打开新窗口失败：{error}");
        }
    });
}

pub fn run() {
    tauri::Builder::default()
        // 关掉 opener 默认注入的链接点击拦截脚本：它会 preventDefault 后走 IPC 打开链接，
        // 而前端没有开放任何 IPC 权限（capabilities 只有 core:default），结果是链接点了没反应，
        // 连同源的 target=_blank 链接也会被它拦下。外链统一由上面的导航回调在 Rust 侧处理。
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        // 「PDF 编辑器」读系统字体用；字体有十几 MB，放到别的线程读，别卡住 webview 的事件回调
        .register_asynchronous_uri_scheme_protocol(system_fonts::SCHEME, |_, request, responder| {
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(system_fonts::respond(&path)));
        })
        .setup(|app| {
            build_window(app.handle(), "main", WebviewUrl::default())?;
            #[cfg(all(windows, feature = "github-updater", not(feature = "verify-cdp")))]
            updater::enable(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动 Tools Master 失败");
}
