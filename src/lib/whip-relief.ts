/**
 * 打小人工具的 Verlet 软绳模拟。
 *
 * 鞭子由一串保持固定距离的质点组成：首个质点跟随手柄轨迹，其余质点
 * 根据上一帧位置、重力与阻尼前进，再通过多轮约束修正恢复绳长。
 * 该模块只处理数学计算，不依赖 React 或浏览器 API，便于单独验证与复用。
 */

export interface WhipPoint {
  x: number;
  y: number;
}

interface VerletPoint extends WhipPoint {
  previousX: number;
  previousY: number;
}

export interface WhipParticle extends WhipPoint {
  velocityX: number;
  velocityY: number;
  life: number;
  size: number;
  ring?: boolean;
  radius?: number;
}

export interface WhipFrame {
  ropePath: string;
  thickPath: string;
  handleX: number;
  handleY: number;
  tipX: number;
  tipY: number;
  tipAngle: number;
  opacity: number;
  particles: WhipParticle[];
}

export interface WhipSimulation {
  /** 将模拟推进至指定的墙钟时间；内部始终使用固定 60Hz 子步长。 */
  advanceTo(elapsedMs: number): WhipFrame;
}

export const WHIP_VIEWBOX = { width: 600, height: 360 } as const;
export const WHIP_DURATION_MS = 2200;
export const WHIP_IMPACT_MS = 930;
export const WHIP_ROOT: WhipPoint = { x: 500, y: 132 };

const SEGMENT_COUNT = 30;
const SEGMENT_LENGTH = 10.5;
const GRAVITY = 0.3;
const DAMPING = 0.992;
const CONSTRAINT_ITERATIONS = 22;
const FRAME_MS = 1000 / 60;
const CRACK_SPEED = 25;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeOutQuad(value: number): number {
  return 1 - (1 - value) * (1 - value);
}

function easeInQuart(value: number): number {
  return value ** 4;
}

function easeOutCubic(value: number): number {
  return 1 - (1 - value) ** 3;
}

function interpolate(a: WhipPoint, b: WhipPoint, amount: number): WhipPoint {
  return {
    x: a.x + (b.x - a.x) * amount,
    y: a.y + (b.y - a.y) * amount,
  };
}

/**
 * 将墙钟时间映射为手柄轨迹进度，使急甩阶段在命中时间附近达到峰值。
 */
export function getWhipProgress(elapsedMs: number): number {
  const windupEnd = WHIP_IMPACT_MS * 0.42;
  if (elapsedMs <= 0) return 0;
  if (elapsedMs <= windupEnd) {
    return 0.34 * easeOutQuad(clamp(elapsedMs / windupEnd, 0, 1));
  }
  if (elapsedMs <= WHIP_IMPACT_MS) {
    const amount = clamp((elapsedMs - windupEnd) / (WHIP_IMPACT_MS - windupEnd), 0, 1);
    return 0.34 + 0.26 * easeInQuart(amount);
  }
  const amount = clamp((elapsedMs - WHIP_IMPACT_MS) / (WHIP_DURATION_MS - WHIP_IMPACT_MS), 0, 1);
  return 0.6 + 0.4 * easeOutCubic(amount);
}

/** 手柄执行“上扬蓄势 → 急速下甩 → 突停回弹 → 复位”的非圆周轨迹。 */
export function getWhipHandlePosition(progress: number, power = 1): WhipPoint {
  const safePower = clamp(power, 0.75, 1.75);
  const rest = WHIP_ROOT;
  const windup = { x: WHIP_ROOT.x + 26, y: WHIP_ROOT.y - 120 };
  const snap = {
    x: windup.x - 170 * safePower,
    y: windup.y + 238 * safePower,
  };
  const recoil = {
    x: windup.x - 137 * safePower,
    y: windup.y + 190 * safePower,
  };
  const p = clamp(progress, 0, 1);

  if (p < 0.32) return interpolate(rest, windup, easeOutQuad(p / 0.32));
  if (p < 0.58) {
    return interpolate(windup, snap, easeInQuart((p - 0.32) / 0.26));
  }
  if (p < 0.64) {
    return interpolate(snap, recoil, easeOutQuad((p - 0.58) / 0.06));
  }
  return interpolate(recoil, rest, easeOutCubic((p - 0.64) / 0.36));
}

/** 使用 Catmull-Rom 控制点把离散质点转换为平滑 SVG 贝塞尔路径。 */
function createSmoothPath(points: WhipPoint[]): string {
  if (points.length === 0) return "";
  let path = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const before = points[index - 1] ?? points[index];
    const current = points[index];
    const next = points[index + 1];
    const after = points[index + 2] ?? next;
    const control1X = current.x + (next.x - before.x) / 6;
    const control1Y = current.y + (next.y - before.y) / 6;
    const control2X = next.x - (after.x - current.x) / 6;
    const control2Y = next.y - (after.y - current.y) / 6;
    path += ` C${control1X.toFixed(2)} ${control1Y.toFixed(2)},${control2X.toFixed(2)} ${control2Y.toFixed(2)},${next.x.toFixed(2)} ${next.y.toFixed(2)}`;
  }
  return path;
}

function createHangingRope(): VerletPoint[] {
  return Array.from({ length: SEGMENT_COUNT }, (_, index) => {
    const ratio = index / (SEGMENT_COUNT - 1);
    const x = WHIP_ROOT.x - ratio * SEGMENT_LENGTH * (SEGMENT_COUNT - 1) * 0.9;
    const y = WHIP_ROOT.y + ratio * SEGMENT_LENGTH * (SEGMENT_COUNT - 1) * 0.3;
    return { x, y, previousX: x, previousY: y };
  });
}

function getOpacity(elapsedMs: number): number {
  if (elapsedMs < 110) return clamp(elapsedMs / 110, 0, 1);
  return clamp((WHIP_DURATION_MS - elapsedMs) / 260, 0, 1);
}

/** 创建一条独立鞭子。power 会同时放大手柄行程和命中粒子数量。 */
export function createWhipSimulation(power = 1): WhipSimulation {
  const safePower = clamp(power, 0.75, 1.75);
  let points = createHangingRope();
  let particles: WhipParticle[] = [];
  let elapsed = 0;
  let hasCracked = false;

  const snapshot = (opacity: number): WhipFrame => {
    const visiblePoints = points.map(({ x, y }) => ({ x, y }));
    const tip = visiblePoints[visiblePoints.length - 1];
    const previousTip = visiblePoints[visiblePoints.length - 2] ?? tip;
    const baseLength = Math.ceil(visiblePoints.length * 0.42);
    return {
      ropePath: createSmoothPath(visiblePoints),
      thickPath: createSmoothPath(visiblePoints.slice(0, baseLength)),
      handleX: visiblePoints[0].x,
      handleY: visiblePoints[0].y,
      tipX: tip.x,
      tipY: tip.y,
      tipAngle: Math.atan2(tip.y - previousTip.y, tip.x - previousTip.x),
      opacity,
      particles: particles.map((particle) => ({ ...particle })),
    };
  };

  const spawnImpactParticles = (tip: VerletPoint, velocityX: number, velocityY: number) => {
    const count = Math.round(14 + safePower * 10);
    particles = Array.from({ length: count }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2 + Math.random() * 6.5;
      return {
        x: tip.x,
        y: tip.y,
        velocityX: Math.cos(angle) * speed + velocityX * 0.18,
        velocityY: Math.sin(angle) * speed + velocityY * 0.18,
        life: 1,
        size: 1.2 + Math.random() * 2.5,
      };
    });
    particles.push({
      x: tip.x,
      y: tip.y,
      velocityX: 0,
      velocityY: 0,
      life: 1,
      size: 0,
      ring: true,
      radius: 4,
    });
  };

  const step = (progress: number) => {
    const handle = getWhipHandlePosition(progress, safePower);

    for (let index = 1; index < points.length; index += 1) {
      const point = points[index];
      const velocityX = (point.x - point.previousX) * DAMPING;
      const velocityY = (point.y - point.previousY) * DAMPING;
      point.previousX = point.x;
      point.previousY = point.y;
      point.x += velocityX;
      point.y += velocityY + GRAVITY;
    }

    points[0] = {
      x: handle.x,
      y: handle.y,
      previousX: handle.x,
      previousY: handle.y,
    };

    for (let pass = 0; pass < CONSTRAINT_ITERATIONS; pass += 1) {
      for (let index = 0; index < points.length - 1; index += 1) {
        const first = points[index];
        const second = points[index + 1];
        const deltaX = second.x - first.x;
        const deltaY = second.y - first.y;
        const distance = Math.hypot(deltaX, deltaY) || 0.001;
        const difference = (distance - SEGMENT_LENGTH) / distance;
        if (index === 0) {
          second.x -= deltaX * difference;
          second.y -= deltaY * difference;
        } else {
          first.x += deltaX * difference * 0.5;
          first.y += deltaY * difference * 0.5;
          second.x -= deltaX * difference * 0.5;
          second.y -= deltaY * difference * 0.5;
        }
      }
    }

    const tip = points[points.length - 1];
    const tipVelocityX = tip.x - tip.previousX;
    const tipVelocityY = tip.y - tip.previousY;
    if (!hasCracked && Math.hypot(tipVelocityX, tipVelocityY) > CRACK_SPEED) {
      hasCracked = true;
      spawnImpactParticles(tip, tipVelocityX, tipVelocityY);
    }

    particles.forEach((particle) => {
      if (particle.ring) {
        particle.radius = (particle.radius ?? 4) + 6;
        particle.life -= 0.07;
        return;
      }
      particle.x += particle.velocityX;
      particle.y += particle.velocityY;
      particle.velocityY += 0.12;
      particle.velocityX *= 0.96;
      particle.velocityY *= 0.96;
      particle.life -= 0.04;
    });
    particles = particles.filter((particle) => particle.life > 0);
  };

  return {
    advanceTo(targetMs: number) {
      const target = clamp(targetMs, 0, WHIP_DURATION_MS);
      if (target < elapsed) {
        points = createHangingRope();
        particles = [];
        elapsed = 0;
        hasCracked = false;
      }
      // 固定步长确保 60/120/144Hz 屏幕得到相同的鞭绳轨迹。
      while (elapsed + FRAME_MS <= target + 0.001) {
        elapsed += FRAME_MS;
        step(getWhipProgress(elapsed));
      }
      return snapshot(getOpacity(target));
    },
  };
}

/** 返回命中时刻的真实鞭梢位置，用于把 SVG 精确对准人物中心。 */
export function getWhipImpactPoint(power = 1): WhipPoint {
  const simulation = createWhipSimulation(power);
  const frame = simulation.advanceTo(WHIP_IMPACT_MS);
  return { x: frame.tipX, y: frame.tipY };
}

/** 把 0–1300ms 的蓄力时长映射到安全的动画强度范围。 */
export function getWhipPower(chargeMs: number): number {
  if (chargeMs <= 100) return 0.85;
  return 0.85 + clamp((chargeMs - 100) / 1200, 0, 1) * 0.8;
}
