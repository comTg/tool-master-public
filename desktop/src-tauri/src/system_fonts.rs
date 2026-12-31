//! 把 Windows 自带的字体交给「PDF 编辑器」，安装包里就不用带字体（方案第六节「系统字体」）。
//!
//! 页面用自定义协议读取（Windows 上是 `http://system-font.localhost/`），不开 IPC：
//! - `/`：JSON 数组，`FONTS` 里本机装了的文件名；
//! - `/<文件名>`：字体内容。TTC 只取第一款、拆成单个字体（雅黑、宋体的第一款就是正文用的那款），
//!   PDFium 的字体回调不认 TTC。
//!
//! 只认 `FONTS` 里写明的文件名，页面没法借它读别的文件。

use std::path::PathBuf;

use tauri::http::{header, Response, StatusCode};

pub const SCHEME: &str = "system-font";

/// 与 overlay/src/lib/pdf-editor/fonts.ts 用到的文件一致
const FONTS: &[&str] = &[
    // 思源：Windows 11 近期版本随系统更新安装，老系统没有
    "NotoSansSC-VF.ttf",
    "NotoSerifSC-VF.ttf",
    // 各版本 Windows 都有
    "msyh.ttc",
    "msyhbd.ttc",
    "simsun.ttc",
    "arial.ttf",
    "arialbd.ttf",
    "ariali.ttf",
    "arialbi.ttf",
    "times.ttf",
    "timesbd.ttf",
    "timesi.ttf",
    "timesbi.ttf",
    "cour.ttf",
    "courbd.ttf",
    "couri.ttf",
    "courbi.ttf",
    // 中文版 Windows 有，雅黑、宋体被删掉时顶上
    "Deng.ttf",
    "Dengb.ttf",
    "simhei.ttf",
];

fn font_path(name: &str) -> Option<PathBuf> {
    let known = FONTS.iter().find(|font| **font == name)?;
    let windows = std::env::var_os("WINDIR")?;
    let path = PathBuf::from(windows).join("Fonts").join(known);
    path.is_file().then_some(path)
}

/// 处理一次请求。读文件要几十毫秒，调用方放到别的线程里跑
pub fn respond(path: &str) -> Response<Vec<u8>> {
    let name = path.trim_start_matches('/');
    let (status, content_type, body) = if name.is_empty() {
        let installed: Vec<_> = FONTS
            .iter()
            .filter(|font| font_path(font).is_some())
            .collect();
        (
            StatusCode::OK,
            "application/json",
            serde_json::json!(installed).to_string().into_bytes(),
        )
    } else {
        let font = font_path(name)
            .and_then(|path| std::fs::read(path).ok())
            .and_then(first_face);
        match font {
            Some(bytes) => (StatusCode::OK, "font/ttf", bytes),
            None => (StatusCode::NOT_FOUND, "text/plain", Vec::new()),
        }
    };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, body.len())
        // 页面在 tauri.localhost（开发时是 127.0.0.1），对这个协议来说是跨源
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .expect("响应头都是固定的合法值")
}

fn u32_at(data: &[u8], at: usize) -> Option<usize> {
    let bytes = data.get(at..at + 4)?;
    Some(u32::from_be_bytes(bytes.try_into().ok()?) as usize)
}

/// 单个字体原样返回；字体集合（TTC）取第一款，把它用到的表搬进一个新的字体文件
fn first_face(data: Vec<u8>) -> Option<Vec<u8>> {
    if data.get(..4)? != b"ttcf" {
        return Some(data);
    }
    let face = u32_at(&data, 12)?;
    let tables = usize::from(u16::from_be_bytes(
        data.get(face + 4..face + 6)?.try_into().ok()?,
    ));
    let directory = 12 + tables * 16;
    // 文件头和表目录照抄，再逐张表改写偏移
    let mut out = data.get(face..face + directory)?.to_vec();
    for index in 0..tables {
        let record = 12 + index * 16;
        let offset = u32_at(&data, face + record + 8)?;
        let length = u32_at(&data, face + record + 12)?;
        let start = u32::try_from(out.len()).ok()?;
        out[record + 8..record + 12].copy_from_slice(&start.to_be_bytes());
        out.extend_from_slice(data.get(offset..offset + length)?);
        out.resize(out.len().next_multiple_of(4), 0);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(font: &[u8], tag: &[u8; 4]) -> Option<Vec<u8>> {
        let count = usize::from(u16::from_be_bytes(font[4..6].try_into().unwrap()));
        (0..count).map(|i| 12 + i * 16).find_map(|at| {
            (&font[at..at + 4] == tag).then(|| {
                let offset = u32_at(font, at + 8).unwrap();
                font[offset..offset + u32_at(font, at + 12).unwrap()].to_vec()
            })
        })
    }

    /// 两款字体共用一张表的最小 TTC
    fn collection() -> Vec<u8> {
        let mut data = b"ttcf\0\x01\0\0\0\0\0\x02".to_vec();
        let (first, second, shared, own) = (20u32, 64u32, 108u32, 113u32);
        data.extend(first.to_be_bytes());
        data.extend(second.to_be_bytes());
        for head in [own, own + 3] {
            data.extend(b"\0\x01\0\0\0\x02\0\0\0\0\0\0");
            for (tag, offset, length) in [(b"glyf", shared, 5u32), (b"head", head, 3)] {
                data.extend(tag);
                data.extend(0u32.to_be_bytes());
                data.extend(offset.to_be_bytes());
                data.extend(length.to_be_bytes());
            }
        }
        data.extend(b"SHAREONETWO");
        data
    }

    #[test]
    fn extracts_the_first_face_of_a_collection() {
        let font = first_face(collection()).unwrap();
        assert_eq!(&font[..4], b"\0\x01\0\0");
        assert_eq!(table(&font, b"glyf").unwrap(), b"SHARE");
        assert_eq!(table(&font, b"head").unwrap(), b"ONE");
        assert_eq!(font.len() % 4, 0);
    }

    #[test]
    fn keeps_single_fonts_and_rejects_broken_collections() {
        let single = b"\0\x01\0\0rest".to_vec();
        assert_eq!(first_face(single.clone()).unwrap(), single);
        let mut truncated = collection();
        truncated.truncate(110);
        assert!(first_face(truncated).is_none());
        assert!(first_face(Vec::new()).is_none());
    }

    #[test]
    fn serves_only_listed_fonts() {
        for path in [
            "/../win.ini",
            "/..%5Cwin.ini",
            "/C:/Windows/win.ini",
            "/MSYH.TTC",
            "/missing.ttf",
        ] {
            assert_eq!(respond(path).status(), StatusCode::NOT_FOUND, "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn serves_the_fonts_every_windows_has() {
        let list: Vec<String> = serde_json::from_slice(respond("/").body()).unwrap();
        for name in ["msyh.ttc", "simsun.ttc", "arial.ttf"] {
            assert!(list.iter().any(|font| font == name), "{name}");
            let response = respond(&format!("/{name}"));
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                &response.body()[..4],
                b"\0\x01\0\0",
                "{name} 应是单个 TrueType 字体"
            );
            assert!(table(response.body(), b"glyf").unwrap().len() > 100_000);
        }
    }
}
