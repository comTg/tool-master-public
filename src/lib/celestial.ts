// 天体位置计算：给定时刻与观察者经纬度，算出太阳/月亮的地平坐标与月相。
//
// 算法取自 Meeus《Astronomical Algorithms》的低精度简化式（截断级数）：
//   - 太阳位置误差 < 0.05°，日出/日落时刻误差 1~3 分钟
//   - 月亮位置误差 < 0.5°，月相照度误差几个百分点
// 对"驱动背景视觉"这个用途远超所需精度，代价只有几十行纯算术，不引依赖。
//
// 纯函数模块：不引入 React、不触碰 DOM、不读取当前时间（时刻一律由调用方传入），
// 因此可以在服务端与客户端安全地跑出完全一致的结果。

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J1970 = 2_440_588;
const J2000 = 2_451_545;
/** 黄赤交角 */
const OBLIQUITY = RAD * 23.4397;
/** 日地平均距离，km。用于算月相时的日月张角 */
const SUN_DISTANCE_KM = 149_598_000;

/** 地平坐标 */
export interface HorizontalCoords {
  /** 高度角，度。0 = 地平线，90 = 天顶，负值表示在地平线以下 */
  altitude: number;
  /** 方位角，度。0 = 正北，90 = 正东，180 = 正南，270 = 正西 */
  azimuth: number;
}

/** 月相 */
export interface MoonPhase {
  /** 被照亮的面积比例。0 = 新月，1 = 满月 */
  fraction: number;
  /** 相位。0 = 新月，0.25 = 上弦，0.5 = 满月，0.75 = 下弦 */
  phase: number;
  /** 是否处于盈（月亮渐圆）阶段。决定月牙亮面在左还是在右 */
  waxing: boolean;
}

/** 观察者位置 */
export interface GeoPoint {
  /** 纬度，度。北正南负 */
  latitude: number;
  /** 经度，度。东正西负 */
  longitude: number;
}

/** 儒略世纪起算的天数（自 J2000.0） */
function toDays(date: Date): number {
  return date.valueOf() / DAY_MS - 0.5 + J1970 - J2000;
}

/** 黄道坐标 → 赤经 */
function rightAscension(lon: number, lat: number): number {
  return Math.atan2(Math.sin(lon) * Math.cos(OBLIQUITY) - Math.tan(lat) * Math.sin(OBLIQUITY), Math.cos(lon));
}

/** 黄道坐标 → 赤纬 */
function declination(lon: number, lat: number): number {
  return Math.asin(Math.sin(lat) * Math.cos(OBLIQUITY) + Math.cos(lat) * Math.sin(OBLIQUITY) * Math.sin(lon));
}

/** 时角 + 观察者纬度 + 赤纬 → 方位角（以正南为 0，向西为正） */
function azimuthFromHourAngle(H: number, phi: number, dec: number): number {
  return Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
}

/** 时角 + 观察者纬度 + 赤纬 → 高度角 */
function altitudeFromHourAngle(H: number, phi: number, dec: number): number {
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
}

/** 格林尼治恒星时（减去观察者西经，得到本地恒星时） */
function siderealTime(days: number, westLon: number): number {
  return RAD * (280.16 + 360.9856235 * days) - westLon;
}

/** 太阳的赤道坐标 */
function sunCoords(days: number) {
  // 平近点角
  const M = RAD * (357.5291 + 0.98560028 * days);
  // 中心差（椭圆轨道对匀速运动的修正）
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  // 真黄经 = 平近点角 + 中心差 + 近日点黄经 + 180°
  const lon = M + C + RAD * 102.9372 + Math.PI;
  return { ra: rightAscension(lon, 0), dec: declination(lon, 0) };
}

/** 月亮的赤道坐标与地月距离 */
function moonCoords(days: number) {
  // 只保留主项：平黄经 / 平近点角 / 升节点角距
  const L = RAD * (218.316 + 13.176396 * days);
  const M = RAD * (134.963 + 13.064993 * days);
  const F = RAD * (93.272 + 13.22935 * days);
  const lon = L + RAD * 6.289 * Math.sin(M);
  const lat = RAD * 5.128 * Math.sin(F);
  const distance = 385_001 - 20_905 * Math.cos(M);
  return { ra: rightAscension(lon, lat), dec: declination(lon, lat), distance };
}

/** 太阳的地平坐标 */
export function getSunPosition(date: Date, at: GeoPoint): HorizontalCoords {
  const westLon = RAD * -at.longitude;
  const phi = RAD * at.latitude;
  const days = toDays(date);
  const c = sunCoords(days);
  const H = siderealTime(days, westLon) - c.ra;
  return {
    altitude: altitudeFromHourAngle(H, phi, c.dec) / RAD,
    // 转换成"以正北为 0、顺时针增大"的罗盘方位角
    azimuth: (azimuthFromHourAngle(H, phi, c.dec) / RAD + 180 + 360) % 360,
  };
}

/** 月亮的地平坐标（含大气折射修正） */
export function getMoonPosition(date: Date, at: GeoPoint): HorizontalCoords {
  const westLon = RAD * -at.longitude;
  const phi = RAD * at.latitude;
  const days = toDays(date);
  const c = moonCoords(days);
  const H = siderealTime(days, westLon) - c.ra;
  let altitude = altitudeFromHourAngle(H, phi, c.dec);
  // 大气折射：贴近地平线时月亮被"抬高"约 0.5°
  altitude += (RAD * 0.017) / Math.tan(altitude + (RAD * 10.26) / (altitude / RAD + 5.1));
  return {
    altitude: altitude / RAD,
    azimuth: (azimuthFromHourAngle(H, phi, c.dec) / RAD + 180 + 360) % 360,
  };
}

/** 月相（与观察者位置无关，只取决于时刻） */
export function getMoonPhase(date: Date): MoonPhase {
  const days = toDays(date);
  const s = sunCoords(days);
  const m = moonCoords(days);

  // 日月地心张角
  const elongation = Math.acos(
    Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra),
  );
  // 相角（从月球看日地夹角）
  const inc = Math.atan2(SUN_DISTANCE_KM * Math.sin(elongation), m.distance - SUN_DISTANCE_KM * Math.cos(elongation));
  // 明暗界线的方位，其符号决定月亮在盈还是在亏
  const limbAngle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra),
  );

  const phase = 0.5 + (0.5 * inc * (limbAngle < 0 ? -1 : 1)) / Math.PI;
  return {
    fraction: (1 + Math.cos(inc)) / 2,
    phase,
    waxing: phase < 0.5,
  };
}
