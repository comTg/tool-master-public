// 观察者位置推断：不请求任何权限、不发任何网络请求，纯靠浏览器自带的时区信息。
//
// 思路：背景视觉只要求"昼夜与晨昏阶段正确"，不需要米级定位。
//   - 经度 ≈ 时区偏移 × 15°（误差 ±7.5°，折算成太阳位置约 ±30 分钟）
//   - 纬度取时区代表城市的纬度（下表），查不到时按半球退化到 ±35°
// 纬度对太阳高度角影响远大于经度，所以表里优先覆盖人口密集时区。
//
// 纯函数模块，唯一的副作用是读取 Intl / Date 的时区信息（仅在客户端调用）。

/** 时区名 → 代表城市纬度（度，北正南负） */
const LATITUDE_BY_TIMEZONE: Record<string, number> = {
  // 亚洲
  "Asia/Shanghai": 31.2,
  "Asia/Chongqing": 29.6,
  "Asia/Harbin": 45.8,
  "Asia/Urumqi": 43.8,
  "Asia/Hong_Kong": 22.3,
  "Asia/Macau": 22.2,
  "Asia/Taipei": 25.0,
  "Asia/Tokyo": 35.7,
  "Asia/Seoul": 37.6,
  "Asia/Singapore": 1.4,
  "Asia/Kuala_Lumpur": 3.1,
  "Asia/Bangkok": 13.8,
  "Asia/Ho_Chi_Minh": 10.8,
  "Asia/Manila": 14.6,
  "Asia/Jakarta": -6.2,
  "Asia/Kolkata": 28.6,
  "Asia/Calcutta": 28.6,
  "Asia/Karachi": 24.9,
  "Asia/Dhaka": 23.8,
  "Asia/Dubai": 25.2,
  "Asia/Riyadh": 24.7,
  "Asia/Tehran": 35.7,
  "Asia/Jerusalem": 31.8,
  // 欧洲
  "Europe/London": 51.5,
  "Europe/Dublin": 53.3,
  "Europe/Lisbon": 38.7,
  "Europe/Madrid": 40.4,
  "Europe/Paris": 48.9,
  "Europe/Brussels": 50.8,
  "Europe/Amsterdam": 52.4,
  "Europe/Berlin": 52.5,
  "Europe/Zurich": 47.4,
  "Europe/Vienna": 48.2,
  "Europe/Rome": 41.9,
  "Europe/Prague": 50.1,
  "Europe/Warsaw": 52.2,
  "Europe/Stockholm": 59.3,
  "Europe/Oslo": 59.9,
  "Europe/Helsinki": 60.2,
  "Europe/Copenhagen": 55.7,
  "Europe/Athens": 38.0,
  "Europe/Istanbul": 41.0,
  "Europe/Kiev": 50.5,
  "Europe/Kyiv": 50.5,
  "Europe/Moscow": 55.8,
  // 非洲
  "Africa/Cairo": 30.0,
  "Africa/Casablanca": 33.6,
  "Africa/Lagos": 6.5,
  "Africa/Nairobi": -1.3,
  "Africa/Johannesburg": -26.2,
  // 美洲
  "America/New_York": 40.7,
  "America/Toronto": 43.7,
  "America/Montreal": 45.5,
  "America/Chicago": 41.9,
  "America/Denver": 39.7,
  "America/Phoenix": 33.4,
  "America/Los_Angeles": 34.1,
  "America/Vancouver": 49.3,
  "America/Anchorage": 61.2,
  "America/Mexico_City": 19.4,
  "America/Bogota": 4.7,
  "America/Lima": -12.0,
  "America/Santiago": -33.4,
  "America/Sao_Paulo": -23.6,
  "America/Argentina/Buenos_Aires": -34.6,
  // 大洋洲
  "Australia/Perth": -31.9,
  "Australia/Adelaide": -34.9,
  "Australia/Brisbane": -27.5,
  "Australia/Melbourne": -37.8,
  "Australia/Sydney": -33.9,
  "Pacific/Auckland": -36.9,
  "Pacific/Honolulu": 21.3,
};

export interface ViewerLocation {
  latitude: number;
  longitude: number;
  /** IANA 时区名，取不到时为空串 */
  timeZone: string;
  /** 纬度是否来自时区表（false 表示走了按半球的兜底值） */
  latitudeFromTable: boolean;
}

/**
 * 由浏览器时区推断观察者位置。
 * 只应在客户端调用——服务端的时区是部署机器的时区，与访客无关。
 */
export function guessViewerLocation(now: Date): ViewerLocation {
  // getTimezoneOffset 返回"本地领先 UTC 的分钟数取负"，取反得到东正西负的偏移
  const offsetHours = -now.getTimezoneOffset() / 60;

  let timeZone = "";
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    // 极老的浏览器没有 Intl.DateTimeFormat().resolvedOptions()，退化到只用偏移
  }

  const tabled = LATITUDE_BY_TIMEZONE[timeZone];
  return {
    longitude: Math.round(offsetHours * 15),
    // 偏移为 0 时无法判断南北半球，按人口分布取北半球中纬度
    latitude: tabled ?? (offsetHours === 0 ? 45 : 35 * Math.sign(offsetHours || 1)),
    timeZone,
    latitudeFromTable: tabled != null,
  };
}
