//! 正式 Windows 发版：后台下载并验签，用户确认后原地安装并重新打开应用。

use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

pub fn enable(app: &AppHandle) {
    // 配置由发版流程显式注入；本地即便只打开 feature 也不联网。
    let Some(config) = app.config().plugins.0.get("updater") else {
        return;
    };
    if config
        .get("requireSignedVersion")
        .and_then(|value| value.as_bool())
        != Some(true)
    {
        eprintln!("桌面更新未配置签名版本校验，已停止检查更新");
        return;
    }
    if let Err(error) = app
        .plugin(tauri_plugin_dialog::init())
        .and_then(|_| app.plugin(tauri_plugin_updater::Builder::new().build()))
    {
        eprintln!("无法加载桌面更新插件：{error}");
        return;
    }
    start(app.clone());
}

fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let updater = match app
            .updater_builder()
            .timeout(Duration::from_secs(120))
            .restart_after_install(true)
            // 默认钩子会在安装器启动前隐藏窗口并清空资源。若启动失败，保留应用供用户继续使用。
            .on_before_exit(|| {})
            .build()
        {
            Ok(updater) => updater,
            Err(error) => {
                eprintln!("无法初始化桌面更新：{error}");
                return;
            }
        };
        // 不阻塞启动。选择稍后时，本次运行不再提示同一版本。
        tokio::time::sleep(Duration::from_secs(8)).await;
        let mut last_offered = None;
        loop {
            match updater.check().await {
                Ok(Some(update))
                    if update.download_url.scheme() != "https"
                        || update.download_url.host_str() != Some("github.com") =>
                {
                    eprintln!("桌面更新清单未指向 GitHub HTTPS 安装包");
                }
                Ok(Some(mut update))
                    if last_offered.as_deref() != Some(update.version.as_str()) =>
                {
                    // 只有 download() 成功返回后，完整安装包才已通过签名验证。
                    update.timeout = Some(Duration::from_secs(5 * 60));
                    match update.download(|_, _| {}, || {}).await {
                        Ok(bytes) => {
                            last_offered = Some(update.version.clone());
                            if confirm_install(&app, &update.version).await {
                                // Windows 安装器接手后当前应用会退出；失败才会回到这里。
                                if let Err(error) = update.install(bytes) {
                                    eprintln!("启动桌面更新安装器失败：{error}");
                                    app.dialog()
                                        .message("无法启动更新安装器。请稍后重试，或从 GitHub Releases 手动下载安装包。")
                                        .title("Tools Master 更新")
                                        .kind(MessageDialogKind::Error)
                                        .show(|_| {});
                                }
                            }
                        }
                        Err(error) => eprintln!("桌面更新下载或验签失败：{error}"),
                    }
                }
                Err(error) => eprintln!("检查桌面更新失败：{error}"),
                _ => {}
            }
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

async fn confirm_install(app: &AppHandle, version: &str) -> bool {
    let dialog = app
        .dialog()
        .message(format!(
            "已下载并验证 Tools Master {version}。安装时会关闭所有应用窗口，完成后重新打开。请先保存当前工作。"
        ))
        .title("Tools Master 更新")
        .buttons(MessageDialogButtons::OkCancelCustom(
            "安装并重启".into(),
            "稍后".into(),
        ));
    let dialog = match app.get_webview_window("main") {
        Some(window) => dialog.parent(&window),
        None => dialog,
    };
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.show(move |confirmed| {
        let _ = send.send(confirmed);
    });
    receive.await.unwrap_or(false)
}
