// 首页背景的地表场景注册表。
//
// 天空（配色、天体、星空、云、雾霭）对所有场景是同一套，见 lib/sky-scene.ts；
// 这里登记的是地平线以下那一半——它决定了"你站在哪儿看这片天"。
//
// 场景的选取标准有两条：地表视觉能与实时天空自然融合，且**与实时天光有化学反应**
// （日照金山、极光、窗户点亮……）。只是换个颜色的地表不值得单独占一档。
//
// 纯数据模块：不含 React。组件映射在 components/home/client/SkyScene/scenes/index.ts。

export const SCENE_IDS = ["ocean", "snow", "glacier", "grassland", "desert", "forest", "city", "cloudsea"] as const;

export type SceneId = (typeof SCENE_IDS)[number];

export interface SceneMeta {
  id: SceneId;
  /** 切换器里显示的名字 */
  label: string;
  /** 一句话说明这个场景的时间联动看点 */
  hint: string;
}

export const SCENES: readonly SceneMeta[] = [
  { id: "ocean", label: "大海", hint: "随日角变形的海面粼光" },
  { id: "snow", label: "雪山", hint: "日出日落时的日照金山" },
  { id: "glacier", label: "冰川", hint: "夜里的极光与冰裂隙" },
  { id: "grassland", label: "草原", hint: "风吹草浪，入夜有萤火" },
  { id: "desert", label: "沙漠", hint: "沙丘明暗侧随太阳翻转" },
  { id: "forest", label: "森林", hint: "晨昏的雾带与丁达尔光" },
  { id: "city", label: "城市", hint: "万家灯火按作息亮灭" },
  { id: "cloudsea", label: "云海", hint: "峰顶之上，日出破云" },
] as const;

/** 服务端首帧与读不到偏好时的兜底场景 */
export const DEFAULT_SCENE: SceneId = "ocean";

export function isSceneId(value: unknown): value is SceneId {
  return typeof value === "string" && (SCENE_IDS as readonly string[]).includes(value);
}

/**
 * 随机挑一个场景。
 * @param exclude 需要避开的场景。用于"再掷一次"时不掷出当前这个——
 *                八分之一的概率原地不动会让用户以为按钮坏了。
 */
export function pickRandomScene(exclude?: SceneId): SceneId {
  const pool = exclude ? SCENE_IDS.filter((id) => id !== exclude) : SCENE_IDS;
  return pool[Math.floor(Math.random() * pool.length)];
}
