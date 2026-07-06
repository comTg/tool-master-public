import { put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { kv } from "@vercel/kv";

export const runtime = "edge";

// 单次上传体积上限(4MB,并留在 Vercel edge 请求体上限之内)
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// content-type 白名单 + mime→ext 映射(修正 `image/svg+xml→.svg+xml` 之类畸形扩展名)
const MIME_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
};

// 仅当配置了 KV 时启用限流(未配置则跳过,不阻断上传)。滑动窗口:每 IP 每分钟 10 次。
const ratelimit =
  process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN
    ? new Ratelimit({ redis: kv, limiter: Ratelimit.slidingWindow(10, "60 s") })
    : null;

export async function POST(req: Request) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return new Response("Missing BLOB_READ_WRITE_TOKEN. Don't forget to add that to your .env file.", {
      status: 401,
    });
  }

  // 限流(按 x-forwarded-for 首个 IP)
  if (ratelimit) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
    const { success } = await ratelimit.limit(`upload:${ip}`);
    if (!success) {
      return new Response("请求过于频繁，请稍后再试。", { status: 429 });
    }
  }

  // content-type 白名单(去掉 charset 等参数)
  const mime = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) {
    return new Response("不支持的文件类型，仅允许上传图片(png/jpg/webp/gif/svg/avif)。", {
      status: 415,
    });
  }

  // 先按 content-length 粗筛
  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_UPLOAD_BYTES) {
    return new Response(`文件过大，最大 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB。`, { status: 413 });
  }

  // 读入后按实际大小复核(content-length 可缺失/伪造)
  const buffer = await req.arrayBuffer();
  if (buffer.byteLength === 0) {
    return new Response("空文件。", { status: 400 });
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    return new Response(`文件过大，最大 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB。`, { status: 413 });
  }

  // 用 mime→ext 映射生成扩展名,避免拼接畸形后缀
  const rawName = req.headers.get("x-vercel-filename") || `upload${ext}`;
  const baseName = rawName.replace(/\.[^/.]+$/, "") || "upload";
  const finalName = `${baseName}${ext}`;

  const blob = await put(finalName, buffer, {
    contentType: mime,
    access: "public",
  });

  return NextResponse.json(blob);
}
