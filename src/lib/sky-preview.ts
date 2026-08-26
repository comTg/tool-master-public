// 首页天空场景的开发预览参数（方案阶段 0 · VOX-00）。
//
// 美术验收要能在「同一时刻、同一场景、同一动画相位」下重现，否则日夜变化和
// 无限动画的相位差会被误读成美术差异。三个参数各解决一件事：
//
//   skyTime=13:53              锁定虚拟时刻。走的是拖拽天体那套 scrubTo，
//                              不另开一条时间线，因此预览到的光影就是真实光影。
//   skyTime=2026-08-25T13:53   连日期一起锁定。月相按日期变，夜间截图不锁日期
//                              两周后重跑就完全对不上，截图矩阵必须用这种写法。
//   scene=ocean                锁定地表场景。不写 localStorage，不污染真实用户的选择。
//   freeze=1                   冻结全部动画相位与过渡，见 globals.css 的 data-sky-freeze。
//
// 只在开发构建生效。需要在生产构建上取景（例如量真实包体积下的拖拽帧率）时，
// 用 NEXT_PUBLIC_SKY_PREVIEW=1 显式打开——默认关闭是为了不给线上访客留一个
// 能把首页时间钉死的 URL 参数。
//
// 纯函数模块：不含 React、不读 window，时刻与查询串都由调用方传入。

import { type SceneId, isSceneId } from "./scenes";

export const SKY_PREVIEW_ENABLED = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SKY_PREVIEW === "1";

export interface SkyPreview {
  /** 锁定的虚拟时刻；未指定为 null */
  at: Date | null;
  /** 锁定的场景；未指定为 null */
  scene: SceneId | null;
  /** 是否冻结动画相位 */
  freeze: boolean;
}

const TIME_ONLY = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const DATE_TIME = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/**
 * 解析 skyTime。两种写法都按**本地时区**理解，因为整份天空渲染吃的就是本地时钟；
 * 换成 UTC 解析会让同一个 URL 在不同机器上出不同的太阳高度角。
 *
 * @param today 只给出 HH:MM 时，用它的年月日补全
 */
export function parseSkyTime(value: string, today: Date): Date | null {
  const dateTime = DATE_TIME.exec(value);
  if (dateTime) {
    const [, y, mo, d, h, mi, s] = dateTime;
    const at = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0), 0);
    return Number.isNaN(at.valueOf()) ? null : at;
  }

  const timeOnly = TIME_ONLY.exec(value);
  if (!timeOnly) return null;
  const [, h, mi, s] = timeOnly;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  return new Date(today.getFullYear(), today.getMonth(), today.getDate(), Number(h), Number(mi), Number(s ?? 0), 0);
}

/**
 * 从查询串读预览参数。三个参数一个都没命中时返回 null，
 * 调用方据此判断「这是普通访问」而不必逐字段比较。
 */
export function readSkyPreview(search: string, today: Date): SkyPreview | null {
  if (!SKY_PREVIEW_ENABLED) return null;

  const params = new URLSearchParams(search);
  const rawTime = params.get("skyTime");
  const rawScene = params.get("scene");

  const at = rawTime ? parseSkyTime(rawTime, today) : null;
  const scene = isSceneId(rawScene) ? rawScene : null;
  const freeze = params.get("freeze") === "1";

  return at || scene || freeze ? { at, scene, freeze } : null;
}
