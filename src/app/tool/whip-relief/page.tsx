"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import {
  WHIP_DURATION_MS,
  WHIP_IMPACT_MS,
  WHIP_ROOT,
  type WhipFrame,
  type WhipParticle,
  type WhipPoint,
  createWhipSimulation,
  getWhipImpactPoint,
  getWhipPower,
} from "@/lib/whip-relief";
import {
  Flame,
  ImagePlus,
  Info,
  Mars,
  Maximize2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Venus,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import {
  type CSSProperties,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

type CharacterType = "male" | "female" | "upload";

interface StrikeState {
  id: number;
  power: number;
  target: WhipPoint;
  /** 播放加速倍率：普通鞭击为 1，狂暴模式加速以支持快速连发。 */
  speed: number;
  /** true 时整条鞭子水平镜像，从目标左侧抽来；狂暴模式据此左右交替。 */
  flip: boolean;
}

const DEFAULT_TARGET_POINT: WhipPoint = { x: 278, y: 230 };
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
// 鞭子的模拟坐标系远大于 600×430 画面：鞭梢会飞到 x≈765、鞭身甩到 x≈1000，
// 为把鞭梢拉回目标点需施加约 443 的位移，从而把手柄挤到画面右侧外。
// 以“命中点（目标）”为中心整体缩放，可让鞭梢仍精准命中，同时把手柄收回画面内。
const WHIP_RENDER_SCALE = 0.55;
// 小人图片占舞台宽度的百分比，可由滑块调整。默认更大以填满画面。
const DEFAULT_CHARACTER_SCALE = 28;
const MIN_CHARACTER_SCALE = 16;
const MAX_CHARACTER_SCALE = 40;
const RELIEF_MESSAGES = [
  "烦恼退散！",
  "今天的压力，到此为止。",
  "啪！坏情绪少了一点。",
  "深呼吸，再把心情放轻一点。",
  "这一鞭，替你出气了。",
];
const FRENZY_MESSAGES = [
  "狂暴连击！",
  "火力全开！",
  "停不下来了！",
  "啪啪啪啪——",
  "全都给你！",
];
// 狂暴模式：每次挥鞭以更快的节奏播放（加速倍率），并按固定间隔连发。
// 间隔略大于加速后的命中时间（≈930ms/3），确保每一鞭的“啪”都能被看到。
const FRENZY_SPEED = 3;
const FRENZY_INTERVAL_MS = 450;

function PixelPerson({ gender }: { gender: "male" | "female" }) {
  const isFemale = gender === "female";
  return (
    <svg
      viewBox="0 0 32 48"
      role="img"
      aria-label={isFemale ? "通用女像素小人" : "通用男像素小人"}
      className="h-full w-full"
      shapeRendering="crispEdges"
    >
      <rect x="10" y="3" width="12" height="3" fill={isFemale ? "#4c1d95" : "#1e293b"} />
      <rect x="7" y="6" width="18" height="10" fill={isFemale ? "#5b21b6" : "#334155"} />
      {isFemale && <rect x="6" y="10" width="3" height="10" fill="#5b21b6" />}
      {isFemale && <rect x="23" y="10" width="3" height="10" fill="#5b21b6" />}
      <rect x="9" y="9" width="14" height="12" fill="#f2b887" />
      <rect x="11" y="12" width="3" height="3" fill="#1f2937" />
      <rect x="18" y="12" width="3" height="3" fill="#1f2937" />
      <rect x="14" y="18" width="5" height="2" fill="#b4534b" />
      <rect x="13" y="21" width="6" height="3" fill="#f2b887" />
      <rect x="8" y="24" width="16" height="13" fill={isFemale ? "#e11d8a" : "#2563eb"} />
      <rect x="5" y="25" width="3" height="12" fill="#f2b887" />
      <rect x="24" y="25" width="3" height="12" fill="#f2b887" />
      {isFemale ? (
        <>
          <rect x="6" y="34" width="20" height="7" fill="#be185d" />
          <rect x="9" y="41" width="5" height="5" fill="#4c1d95" />
          <rect x="18" y="41" width="5" height="5" fill="#4c1d95" />
        </>
      ) : (
        <>
          <rect x="9" y="37" width="6" height="9" fill="#1e3a8a" />
          <rect x="17" y="37" width="6" height="9" fill="#1e3a8a" />
        </>
      )}
      <rect x="8" y="45" width="7" height="2" fill="#111827" />
      <rect x="17" y="45" width="7" height="2" fill="#111827" />
    </svg>
  );
}

function paintParticles(group: SVGGElement | null, particles: WhipParticle[]) {
  if (!group) return;
  group.replaceChildren();
  const namespace = "http://www.w3.org/2000/svg";
  particles.forEach((particle) => {
    const circle = document.createElementNS(namespace, "circle");
    circle.setAttribute("cx", String(particle.x));
    circle.setAttribute("cy", String(particle.y));
    if (particle.ring) {
      circle.setAttribute("r", String(particle.radius ?? 4));
      circle.setAttribute("fill", "none");
      circle.setAttribute("stroke", `rgba(253, 224, 71, ${particle.life * 0.85})`);
      circle.setAttribute("stroke-width", String(Math.max(0.6, particle.life * 3.5)));
    } else {
      circle.setAttribute("r", String(Math.max(0.3, particle.size * particle.life)));
      circle.setAttribute("fill", `rgba(255, 196, 68, ${particle.life})`);
    }
    group.appendChild(circle);
  });
}

function WhipOverlay({ strike }: { strike: StrikeState }) {
  const stageRef = useRef<SVGGElement | null>(null);
  const handleRef = useRef<SVGGElement | null>(null);
  const ropeRef = useRef<SVGPathElement | null>(null);
  const thickRef = useRef<SVGPathElement | null>(null);
  const tipRef = useRef<SVGGElement | null>(null);
  const particlesRef = useRef<SVGGElement | null>(null);
  const impactPoint = useMemo(() => getWhipImpactPoint(strike.power), [strike.power]);
  const offset = {
    // 绳索模拟的鞭梢在命中帧越过根节点向右飞出；绘制时水平镜像，
    // 才能让手柄位于目标右侧、鞭梢从右向左准确落到所选位置。
    x: strike.target.x - (600 - impactPoint.x),
    y: strike.target.y - impactPoint.y,
  };
  const targetStyle = {
    "--target-x": `${(strike.target.x / 600) * 100}%`,
    "--target-y": `${(strike.target.y / 430) * 100}%`,
    "--whip-power": strike.power,
    "--whip-speed": strike.speed,
  } as CSSProperties;

  const stars = useMemo(
    () =>
      Array.from({ length: Math.round(12 + strike.power * 8) }, (_, index) => {
        const angle = Math.random() * Math.PI * 2;
        const distance = 34 + Math.random() * 64;
        return {
          id: `${strike.id}-${index}`,
          x: Math.cos(angle) * distance,
          y: Math.sin(angle) * distance - 8,
          delay: 0.9 + Math.random() * 0.13,
          size: 8 + Math.random() * 10,
        };
      }),
    [strike.id, strike.power],
  );

  useEffect(() => {
    const simulation = createWhipSimulation(strike.power);
    const paint = (frame: WhipFrame) => {
      stageRef.current?.setAttribute("opacity", String(frame.opacity));
      const handleOffsetX = frame.handleX - WHIP_ROOT.x;
      const handleOffsetY = frame.handleY - WHIP_ROOT.y;
      handleRef.current?.setAttribute("transform", `translate(${handleOffsetX} ${handleOffsetY})`);
      ropeRef.current?.setAttribute("d", frame.ropePath);
      thickRef.current?.setAttribute("d", frame.thickPath);
      tipRef.current?.setAttribute(
        "transform",
        `translate(${frame.tipX} ${frame.tipY}) rotate(${(frame.tipAngle * 180) / Math.PI})`,
      );
      paintParticles(particlesRef.current, frame.particles);
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      paint(simulation.advanceTo(WHIP_IMPACT_MS));
      return;
    }

    const startedAt = performance.now();
    let animationFrame = 0;
    const tick = () => {
      // 用加速倍率放大墙钟时间，狂暴模式下同一条鞭子在更短时间内完成整段动画。
      const elapsed = Math.min((performance.now() - startedAt) * strike.speed, WHIP_DURATION_MS);
      paint(simulation.advanceTo(elapsed));
      if (elapsed < WHIP_DURATION_MS) animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrame);
  }, [strike.id, strike.power, strike.speed]);

  return (
    <div className="whip-relief-overlay" aria-hidden="true" style={targetStyle}>
      <div className="whip-relief-flash" />
      <div className="whip-relief-shake">
        <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 600 430">
          <title>鞭打动画</title>
          <defs>
            <linearGradient id={`whip-handle-${strike.id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#b77938" />
              <stop offset="100%" stopColor="#5c3216" />
            </linearGradient>
          </defs>
          <g
            transform={`translate(${strike.target.x} ${strike.target.y}) scale(${
              strike.flip ? -WHIP_RENDER_SCALE : WHIP_RENDER_SCALE
            } ${WHIP_RENDER_SCALE}) translate(${-strike.target.x} ${-strike.target.y})`}
          >
            <g ref={stageRef} transform={`translate(${offset.x} ${offset.y})`} opacity="0">
              <g transform="translate(600 0) scale(-1 1)">
              <g ref={handleRef}>
                <path
                  d="M500 132 L438 170"
                  fill="none"
                  stroke={`url(#whip-handle-${strike.id})`}
                  strokeWidth="13"
                  strokeLinecap="round"
                />
                <path d="M449 164 L428 177" fill="none" stroke="#3f2515" strokeWidth="16" strokeLinecap="round" />
              </g>
              <path
                ref={thickRef}
                fill="none"
                stroke="#6f3d1d"
                strokeWidth="4.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <path
                ref={ropeRef}
                fill="none"
                stroke="#23150d"
                strokeWidth="2.2"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <g ref={tipRef}>
                <path
                  d="M0 0 L21 -7 M0 2 L25 12"
                  fill="none"
                  stroke="#170e09"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
              <g ref={particlesRef} />
              </g>
            </g>
          </g>
        </svg>

        <div className="whip-relief-impact-word">啪！</div>
        {stars.map((star) => (
          <span
            key={star.id}
            className="whip-relief-star"
            style={
              {
                "--burst-x": `${star.x}px`,
                "--burst-y": `${star.y}px`,
                width: `${star.size}px`,
                height: `${star.size}px`,
                animationDelay: `${star.delay / strike.speed}s`,
              } as CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
}

// 本地音效（放在 public/audio 下，仅本地加载）。
const WHIP_SWING_SOUND_URL = "/audio/xiu_pia.mp3";
// xiu_pia 文件里“啪”的峰值约在 0.3s 处；据此把破空声的爆点对齐到视觉命中时刻。
const XIU_PIA_CRACK_OFFSET = 0.3;
const HURT_SOUND_URLS = ["/audio/man_hurt_1.mp3", "/audio/man_hurt_2.mp3"];
// 受击惨叫比“啪”稍晚一点播放，形成“打中 → 惨叫”的先后层次。
const HURT_SOUND_DELAY = 0.12;
let whipSwingBuffer: AudioBuffer | null = null;
let hurtSoundBuffers: AudioBuffer[] = [];
let soundLoadStarted = false;

// 进入页面即预解码全部音效，不必等用户触发。
// 优先用 OfflineAudioContext 解码：无需用户手势即可完成，也不会触发浏览器自动播放警告；
// 缺少该 API 时回退到共享的在线 AudioContext。
function preloadWhipSounds() {
  if (soundLoadStarted) return;
  soundLoadStarted = true;
  const OfflineCtx =
    window.OfflineAudioContext ??
    (window as typeof window & { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const decodeContext: BaseAudioContext | null = OfflineCtx ? new OfflineCtx(1, 1, 44100) : getSharedAudioContext();
  if (!decodeContext) {
    soundLoadStarted = false;
    return;
  }
  const decode = async (url: string) => {
    const response = await fetch(url);
    const encoded = await response.arrayBuffer();
    return decodeContext.decodeAudioData(encoded);
  };
  void decode(WHIP_SWING_SOUND_URL)
    .then((buffer) => {
      whipSwingBuffer = buffer;
    })
    .catch(() => {
      whipSwingBuffer = null;
    });
  void Promise.all(HURT_SOUND_URLS.map(decode))
    .then((buffers) => {
      hurtSoundBuffers = buffers;
    })
    .catch(() => {
      hurtSoundBuffers = [];
    });
}

// 复用同一个 AudioContext：狂暴模式每秒连发数次，频繁新建 context 会触发浏览器数量上限。
let sharedAudioContext: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  try {
    const AudioContextClass =
      window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!sharedAudioContext || sharedAudioContext.state === "closed") {
      sharedAudioContext = new AudioContextClass();
    }
    void sharedAudioContext.resume();
    preloadWhipSounds();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

function playWhipSound(power: number, speed = 1) {
  const context = getSharedAudioContext();
  if (!context) return;
  try {
    const now = context.currentTime;
    const impactAt = now + WHIP_IMPACT_MS / speed / 1000;

    // 鞭子破空声（咻啪）：优先用真实音效，并把文件里的“啪”对齐到命中时刻。
    if (whipSwingBuffer) {
      const swing = context.createBufferSource();
      const swingGain = context.createGain();
      swing.buffer = whipSwingBuffer;
      swingGain.gain.value = 0.9;
      swing.connect(swingGain).connect(context.destination);
      swing.start(Math.max(now, impactAt - XIU_PIA_CRACK_OFFSET));
    } else {
      // 未加载完成（或加载失败）时，回退到合成“嗖 + 啪”。
      const swoosh = context.createOscillator();
      const swooshGain = context.createGain();
      swoosh.type = "sawtooth";
      swoosh.frequency.setValueAtTime(90, now);
      swoosh.frequency.exponentialRampToValueAtTime(520 * power, impactAt);
      swooshGain.gain.setValueAtTime(0.0001, now);
      swooshGain.gain.exponentialRampToValueAtTime(0.045, Math.max(now + 0.01, impactAt - 0.06));
      swooshGain.gain.exponentialRampToValueAtTime(0.0001, impactAt);
      swoosh.connect(swooshGain).connect(context.destination);
      swoosh.start(now);
      swoosh.stop(impactAt + 0.02);

      const sampleRate = context.sampleRate;
      const crackBuffer = context.createBuffer(1, Math.floor(sampleRate * 0.11), sampleRate);
      const data = crackBuffer.getChannelData(0);
      for (let index = 0; index < data.length; index += 1) {
        const envelope = (1 - index / data.length) ** 5;
        data[index] = (Math.random() * 2 - 1) * envelope;
      }
      const crack = context.createBufferSource();
      const crackFilter = context.createBiquadFilter();
      const crackGain = context.createGain();
      crack.buffer = crackBuffer;
      crackFilter.type = "highpass";
      crackFilter.frequency.value = 850;
      crackGain.gain.value = Math.min(0.55, 0.3 * power);
      crack.connect(crackFilter).connect(crackGain).connect(context.destination);
      crack.start(impactAt);
    }

    // 命中瞬间叠加一条随机真实受击音效。
    if (hurtSoundBuffers.length > 0) {
      const buffer = hurtSoundBuffers[Math.floor(Math.random() * hurtSoundBuffers.length)];
      const hurt = context.createBufferSource();
      const hurtGain = context.createGain();
      hurt.buffer = buffer;
      hurtGain.gain.value = 0.9;
      hurt.connect(hurtGain).connect(context.destination);
      hurt.start(impactAt + HURT_SOUND_DELAY);
    }
  } catch {
    // 浏览器禁用 Web Audio 时保留视觉效果，不打断交互。
  }
}

export default function WhipReliefPage() {
  const [character, setCharacter] = useState<CharacterType>("male");
  const [personName, setPersonName] = useState("压力小人");
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [strike, setStrike] = useState<StrikeState | null>(null);
  const [strikeCount, setStrikeCount] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [charging, setCharging] = useState(false);
  const [chargeProgress, setChargeProgress] = useState(0);
  const [characterScale, setCharacterScale] = useState(DEFAULT_CHARACTER_SCALE);
  const [targetPoint, setTargetPoint] = useState<WhipPoint>(DEFAULT_TARGET_POINT);
  const [message, setMessage] = useState("点击人物任意位置快速击打，或按住按钮蓄力");
  const [frenzy, setFrenzy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chargeStartRef = useRef<number | null>(null);
  const nextStrikeIdRef = useRef(0);
  const strikeCountRef = useRef(0);
  // 用 ref 保存最新值，供狂暴连发的定时器读取而不必让其 effect 依赖这些频繁变化的状态。
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const targetPointRef = useRef(targetPoint);
  targetPointRef.current = targetPoint;

  // 进入页面即预加载音效，避免首次挥鞭时才去下载/解码。
  useEffect(() => {
    preloadWhipSounds();
  }, []);

  useEffect(() => {
    return () => {
      if (uploadedUrl) URL.revokeObjectURL(uploadedUrl);
    };
  }, [uploadedUrl]);

  useEffect(() => {
    if (!strike) return;
    const timer = window.setTimeout(() => setStrike(null), WHIP_DURATION_MS / strike.speed);
    return () => window.clearTimeout(timer);
  }, [strike]);

  useEffect(() => {
    if (!charging) return;
    let animationFrame = 0;
    const tick = () => {
      const startedAt = chargeStartRef.current;
      if (startedAt == null) return;
      setChargeProgress(Math.min(1, (performance.now() - startedAt) / 1300));
      animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrame);
  }, [charging]);

  const displayName = personName.trim() || "无名小人";

  // 统一的发鞭出口：递增唯一 id 与计数，更新文案并播放音效。用 ref 读取最新值以保持稳定引用。
  const commitStrike = useCallback((power: number, target: WhipPoint, speed: number, frenzyMode: boolean) => {
    nextStrikeIdRef.current += 1;
    strikeCountRef.current += 1;
    const count = strikeCountRef.current;
    // 狂暴模式按计数奇偶左右交替出鞭；普通鞭击固定从右侧。
    const flip = frenzyMode && count % 2 === 0;
    setStrike({ id: nextStrikeIdRef.current, power, target, speed, flip });
    setStrikeCount(count);
    setMessage(
      frenzyMode
        ? FRENZY_MESSAGES[count % FRENZY_MESSAGES.length]
        : RELIEF_MESSAGES[(count - 1) % RELIEF_MESSAGES.length],
    );
    if (soundEnabledRef.current) playWhipSound(power, speed);
  }, []);

  const fireWhip = useCallback(
    (power: number, target = targetPoint) => {
      if (strike || frenzy) return;
      commitStrike(power, target, 1, false);
    },
    [commitStrike, frenzy, strike, targetPoint],
  );

  // 狂暴模式：开启后以固定间隔连发加速鞭击，落点在当前瞄准点附近抖动，直到再次关闭。
  useEffect(() => {
    if (!frenzy) return;
    let cancelled = false;
    const fireOnce = () => {
      if (cancelled) return;
      const base = targetPointRef.current;
      const target = {
        x: Math.min(580, Math.max(20, base.x + (Math.random() * 2 - 1) * 34)),
        y: Math.min(408, Math.max(20, base.y + (Math.random() * 2 - 1) * 44)),
      };
      const power = 0.95 + Math.random() * 0.7;
      commitStrike(power, target, FRENZY_SPEED, true);
    };
    fireOnce();
    const interval = window.setInterval(fireOnce, FRENZY_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [commitStrike, frenzy]);

  const handleStageClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) {
      if (!strike && !frenzy) fireWhip(1, targetPoint);
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = {
      x: Math.min(590, Math.max(10, ((event.clientX - bounds.left) / bounds.width) * 600)),
      y: Math.min(420, Math.max(10, ((event.clientY - bounds.top) / bounds.height) * 430)),
    };
    setTargetPoint(point);
    // 狂暴模式下点击只改变落点，连发会自动追到新位置；否则正常发一鞭。
    if (frenzy || strike) return;
    fireWhip(1, point);
  };

  const handleChargeStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (strike || frenzy) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 某些浏览器不支持 pointer capture，仍可继续蓄力。
    }
    chargeStartRef.current = performance.now();
    setChargeProgress(0);
    setCharging(true);
  };

  const handleChargeRelease = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const startedAt = chargeStartRef.current;
    if (startedAt == null) return;
    const duration = performance.now() - startedAt;
    chargeStartRef.current = null;
    setCharging(false);
    setChargeProgress(0);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // pointer 已被浏览器释放时无需额外处理。
    }
    fireWhip(getWhipPower(duration));
  };

  const cancelCharge = () => {
    chargeStartRef.current = null;
    setCharging(false);
    setChargeProgress(0);
  };

  const handleKeyboardClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) fireWhip(1);
  };

  const handleUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("请选择图片文件");
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      toast.error("图片不能超过 10MB");
      return;
    }
    setUploadedUrl(URL.createObjectURL(file));
    setCharacter("upload");
    toast.success("图片已在浏览器本地载入");
  };

  const reset = () => {
    setCharacter("male");
    setPersonName("压力小人");
    setUploadedUrl(null);
    setFrenzy(false);
    setStrike(null);
    strikeCountRef.current = 0;
    setStrikeCount(0);
    setTargetPoint(DEFAULT_TARGET_POINT);
    setCharacterScale(DEFAULT_CHARACTER_SCALE);
    cancelCharge();
    setMessage("点击人物任意位置快速击打，或按住按钮蓄力");
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <header className="flex shrink-0 items-center justify-center gap-2">
          <Zap className="size-5 text-amber-500 sm:size-6" />
          <h1 className="text-lg font-bold sm:text-2xl">打小人</h1>
          <span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">
            图片仅在浏览器本地使用，不上传服务器
          </span>
        </header>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,350px)_1fr]">
          <Card className="min-w-0 gap-4 p-4 sm:p-5">
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="font-semibold">1. 选择小人形象</Label>
                <span className="text-[11px] text-muted-foreground">点击切换</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  aria-pressed={character === "male"}
                  onClick={() => setCharacter("male")}
                  className={cn(
                    "flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border p-2 text-xs transition-colors",
                    character === "male"
                      ? "border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                      : "hover:bg-muted",
                  )}
                >
                  <span className="h-14 w-10">
                    <PixelPerson gender="male" />
                  </span>
                  <span className="flex items-center gap-1">
                    <Mars className="size-3" />
                    通用男
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={character === "female"}
                  onClick={() => setCharacter("female")}
                  className={cn(
                    "flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border p-2 text-xs transition-colors",
                    character === "female"
                      ? "border-pink-500 bg-pink-500/10 text-pink-700 dark:text-pink-300"
                      : "hover:bg-muted",
                  )}
                >
                  <span className="h-14 w-10">
                    <PixelPerson gender="female" />
                  </span>
                  <span className="flex items-center gap-1">
                    <Venus className="size-3" />
                    通用女
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={character === "upload"}
                  onClick={() => fileInputRef.current?.click()}
                  className={cn(
                    "flex min-h-24 flex-col items-center justify-center gap-2 rounded-lg border p-2 text-xs transition-colors",
                    character === "upload"
                      ? "border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-dashed hover:bg-muted",
                  )}
                >
                  {uploadedUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- Blob URL 只存在于本地浏览器，不能交给图片优化服务。
                    <img src={uploadedUrl} alt="已上传的小人形象" className="size-14 rounded-md object-cover" />
                  ) : (
                    <ImagePlus className="size-8 text-muted-foreground" />
                  )}
                  <span>{uploadedUrl ? "更换图片" : "上传图片"}</span>
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={handleUpload}
              />
            </section>

            <section className="space-y-2">
              <Label htmlFor="whip-person-name" className="font-semibold">
                2. 给小人命名
              </Label>
              <Input
                id="whip-person-name"
                value={personName}
                maxLength={24}
                placeholder="例如：坏情绪、拖延症……"
                onChange={(event) => setPersonName(event.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">留空时显示“无名小人”，最多 24 个字</p>
            </section>

            <section className="space-y-3">
              <Label className="font-semibold">3. 发泄设置</Label>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Maximize2 className="size-3.5" />
                    图片大小
                  </span>
                  <span className="tabular-nums text-muted-foreground">{characterScale}%</span>
                </div>
                <Slider
                  value={[characterScale]}
                  min={MIN_CHARACTER_SCALE}
                  max={MAX_CHARACTER_SCALE}
                  step={1}
                  onValueChange={(value) => setCharacterScale(value[0])}
                  aria-label="调整小人图片大小"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={soundEnabled}
                  onClick={() => setSoundEnabled((enabled) => !enabled)}
                >
                  {soundEnabled ? <Volume2 /> : <VolumeX />}
                  {soundEnabled ? "音效已开" : "音效已关"}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={reset}>
                  <RotateCcw />
                  重置
                </Button>
              </div>
            </section>

            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 text-xs leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              上传图片只会生成本地预览地址，不经过网络，也不会保存到服务器。
            </div>
          </Card>

          <Card className="min-w-0 gap-3 overflow-hidden p-3 sm:p-4">
            <button
              type="button"
              className="whip-relief-stage relative block aspect-[600/430] w-full min-w-0 cursor-crosshair overflow-hidden rounded-xl border bg-[radial-gradient(circle_at_top,_rgba(251,191,36,0.14),_transparent_44%),linear-gradient(180deg,hsl(var(--muted)/.72),hsl(var(--background)))] text-left text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`点击画面指定位置鞭打${displayName}`}
              disabled={!frenzy && Boolean(strike)}
              onClick={handleStageClick}
            >
              <div className="whip-relief-pixel-grid absolute inset-0 opacity-35" />
              <div className="absolute inset-x-0 bottom-0 h-[22%] border-t bg-amber-950/5 dark:bg-amber-100/5" />

              <div
                key={strike?.id ?? "idle"}
                className={cn("whip-relief-target", strike && "whip-relief-target-hit")}
                style={
                  {
                    "--whip-power": strike?.power ?? 1,
                    "--whip-speed": strike?.speed ?? 1,
                    "--whip-dir": strike?.flip ? -1 : 1,
                    "--character-width": `${characterScale}%`,
                  } as CSSProperties
                }
              >
                <div className="whip-relief-character-frame">
                  {character === "upload" && uploadedUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- 使用本地 Blob URL，确保图片不上传。
                    <img
                      src={uploadedUrl}
                      alt={`${displayName}的形象`}
                      className="h-full w-full object-cover [image-rendering:auto]"
                    />
                  ) : (
                    <PixelPerson gender={character === "female" ? "female" : "male"} />
                  )}
                </div>
                <div className="whip-relief-nameplate" title={displayName}>
                  {displayName}
                </div>
              </div>

              <span
                className={cn("whip-relief-aim-marker", strike && "opacity-0")}
                style={{
                  left: `${(targetPoint.x / 600) * 100}%`,
                  top: `${(targetPoint.y / 430) * 100}%`,
                }}
              />

              {strike && <WhipOverlay key={strike.id} strike={strike} />}
            </button>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <Button
                type="button"
                size="lg"
                disabled={Boolean(strike) || frenzy}
                onPointerDown={handleChargeStart}
                onPointerUp={handleChargeRelease}
                onPointerCancel={cancelCharge}
                onClick={handleKeyboardClick}
                className="whip-relief-action relative h-11 flex-1 touch-none overflow-hidden bg-amber-500 text-amber-950 hover:bg-amber-400 sm:h-12"
                style={{ "--charge-progress": chargeProgress } as CSSProperties}
              >
                <span className="whip-relief-charge-fill" />
                <Zap className="relative z-10" />
                <span className="relative z-10">
                  {frenzy
                    ? "狂暴进行中…"
                    : strike
                      ? "正在挥鞭…"
                      : charging
                        ? `蓄力 ${Math.round(chargeProgress * 100)}%`
                        : "按住蓄力 · 松开鞭打"}
                </span>
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                aria-pressed={frenzy}
                onClick={() => setFrenzy((value) => !value)}
                className={cn(
                  "h-11 shrink-0 gap-1.5 border-red-500/40 sm:h-12",
                  frenzy
                    ? "whip-relief-frenzy-active border-red-600 bg-red-600 text-white hover:bg-red-600 hover:text-white"
                    : "bg-red-500/10 text-red-600 hover:bg-red-500/20 hover:text-red-600 dark:text-red-400",
                )}
              >
                <Flame className={cn("size-4", frenzy && "animate-pulse")} />
                {frenzy ? "停止狂暴" : "狂暴模式"}
              </Button>
              <div className="flex h-11 min-w-28 items-center justify-center gap-2 rounded-lg border px-3 text-sm tabular-nums sm:h-12">
                <Sparkles className="size-4 text-amber-500" />
                已发泄 <b>{strikeCount}</b> 次
              </div>
            </div>

            <div
              className="flex min-h-9 items-center justify-center rounded-lg bg-muted/50 px-3 text-center text-sm"
              aria-live="polite"
            >
              {message}
            </div>
          </Card>
        </div>

        <details className="shrink-0 rounded-lg border px-3 py-1.5 text-xs text-muted-foreground sm:px-4 sm:py-2 sm:text-sm">
          <summary className="flex cursor-pointer select-none items-center gap-1.5 font-medium text-foreground">
            <Info className="size-3.5" />
            怎么玩
          </summary>
          <p className="mt-2 leading-relaxed">
            选择通用像素小人或上传图片，给它起个名字；点击人物任意部位会直接命中该位置，蓄力按钮会攻击最近一次选择的位置，长按约
            1.3 秒可蓄满力。开启“狂暴模式”会以更快节奏对准最近一次落点自动连发，狂暴时点击画面可随时改变落点，再次点击按钮即停止。动画使用本地
            SVG 与软绳物理模拟，关闭页面后上传图片不会保留。
          </p>
        </details>
      </div>

      <style jsx global>{`
        .whip-relief-stage {
          isolation: isolate;
        }

        .whip-relief-stage:disabled {
          cursor: wait;
        }

        .whip-relief-pixel-grid {
          background-image:
            linear-gradient(rgba(120, 94, 54, 0.12) 1px, transparent 1px),
            linear-gradient(90deg, rgba(120, 94, 54, 0.12) 1px, transparent 1px);
          background-size: 18px 18px;
        }

        .whip-relief-target {
          position: absolute;
          z-index: 3;
          left: 46.333%;
          top: 53.488%;
          width: var(--character-width, 28%);
          transform: translate(-50%, -50%);
          transform-origin: 50% 58%;
        }

        .whip-relief-character-frame {
          aspect-ratio: 2 / 3;
          width: 100%;
          overflow: hidden;
          border: 3px solid rgba(255, 255, 255, 0.85);
          border-radius: 10px;
          background: rgba(255, 255, 255, 0.7);
          box-shadow: 0 12px 24px rgba(77, 49, 21, 0.18);
          image-rendering: pixelated;
        }

        .whip-relief-nameplate {
          position: absolute;
          left: 50%;
          bottom: -22px;
          max-width: 150%;
          transform: translateX(-50%);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          border: 1px solid rgba(120, 75, 25, 0.25);
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.9);
          padding: 3px 10px;
          color: #6b3e16;
          font-size: clamp(9px, 1.8vw, 14px);
          font-weight: 700;
          box-shadow: 0 4px 12px rgba(77, 49, 21, 0.12);
        }

        .dark .whip-relief-nameplate {
          border-color: rgba(251, 191, 36, 0.22);
          background: rgba(28, 25, 23, 0.9);
          color: #fde68a;
        }

        .whip-relief-aim-marker {
          position: absolute;
          z-index: 4;
          width: clamp(14px, 3vw, 22px);
          height: clamp(14px, 3vw, 22px);
          transform: translate(-50%, -50%);
          border: 2px dashed rgba(239, 68, 68, 0.75);
          border-radius: 999px;
          pointer-events: none;
          transition: left 0.16s ease, top 0.16s ease, opacity 0.12s ease;
        }

        .whip-relief-aim-marker::after {
          content: "";
          position: absolute;
          left: 50%;
          top: 50%;
          width: 4px;
          height: 4px;
          transform: translate(-50%, -50%);
          border-radius: 999px;
          background: #ef4444;
          box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.8);
        }

        .whip-relief-overlay,
        .whip-relief-shake,
        .whip-relief-flash {
          position: absolute;
          inset: 0;
          pointer-events: none;
        }

        .whip-relief-overlay {
          z-index: 5;
        }

        .whip-relief-flash {
          background: radial-gradient(
            circle at var(--target-x, 46.333%) var(--target-y, 53.488%),
            rgba(255, 235, 112, 0.72),
            rgba(251, 146, 60, 0.2) 18%,
            transparent 52%
          );
          animation: whip-relief-flash calc(2.2s / var(--whip-speed, 1)) ease-out both;
        }

        .whip-relief-shake {
          animation: whip-relief-shake calc(0.42s / var(--whip-speed, 1)) ease-out calc(0.9s / var(--whip-speed, 1)) both;
        }

        .whip-relief-impact-word,
        .whip-relief-star {
          position: absolute;
          z-index: 8;
          left: var(--target-x, 46.333%);
          top: var(--target-y, 53.488%);
          pointer-events: none;
        }

        .whip-relief-impact-word {
          color: #ef4444;
          font-size: calc(clamp(28px, 6vw, 62px) * var(--whip-power, 1));
          font-weight: 950;
          letter-spacing: 0.04em;
          opacity: 0;
          text-shadow: 0 2px white, 3px 4px rgba(0, 0, 0, 0.2);
          white-space: nowrap;
          animation: whip-relief-word calc(0.72s / var(--whip-speed, 1)) ease-out calc(0.91s / var(--whip-speed, 1)) both;
        }

        .whip-relief-star {
          background: #fde047;
          clip-path: polygon(50% 0%, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%);
          filter: drop-shadow(0 0 5px rgba(250, 204, 21, 0.9));
          opacity: 0;
          animation: whip-relief-star calc(0.68s / var(--whip-speed, 1)) ease-out both;
        }

        .whip-relief-target-hit {
          animation: whip-relief-target-hit calc(0.76s / var(--whip-speed, 1)) cubic-bezier(0.36, 0.07, 0.19, 0.97)
            calc(0.93s / var(--whip-speed, 1)) both;
        }

        .whip-relief-frenzy-active {
          animation: whip-relief-frenzy-pulse 0.7s ease-in-out infinite;
        }

        @keyframes whip-relief-frenzy-pulse {
          0%,
          100% {
            box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.55);
          }
          50% {
            box-shadow: 0 0 0 7px rgba(220, 38, 38, 0);
          }
        }

        .whip-relief-action .whip-relief-charge-fill {
          position: absolute;
          inset: 0;
          transform: scaleX(var(--charge-progress, 0));
          transform-origin: left;
          background: linear-gradient(90deg, rgba(255, 255, 255, 0.12), rgba(239, 68, 68, 0.5));
          transition: transform 60ms linear;
        }

        @keyframes whip-relief-flash {
          0%, 34%, 100% { opacity: 0; }
          42% { opacity: 1; }
          58% { opacity: 0.16; }
        }

        @keyframes whip-relief-shake {
          0%, 100% { transform: translate(0, 0); }
          18% { transform: translate(-8px, 5px); }
          36% { transform: translate(7px, -4px); }
          54% { transform: translate(-5px, 3px); }
          72% { transform: translate(3px, -1px); }
        }

        @keyframes whip-relief-target-hit {
          0%, 100% { transform: translate(-50%, -50%) rotate(0deg) scale(1); }
          15% { transform: translate(calc(-50% - 9px * var(--whip-power) * var(--whip-dir, 1)), calc(-50% + 5px)) rotate(calc(-15deg * var(--whip-power) * var(--whip-dir, 1))) scale(0.9); }
          32% { transform: translate(calc(-50% + 8px * var(--whip-power) * var(--whip-dir, 1)), calc(-50% - 4px)) rotate(calc(12deg * var(--whip-power) * var(--whip-dir, 1))) scale(1.08); }
          50% { transform: translate(calc(-50% - 5px * var(--whip-dir, 1)), calc(-50% + 2px)) rotate(calc(-8deg * var(--whip-dir, 1))); }
          68% { transform: translate(calc(-50% + 3px * var(--whip-dir, 1)), -50%) rotate(calc(5deg * var(--whip-dir, 1))); }
          84% { transform: translate(calc(-50% - 2px * var(--whip-dir, 1)), -50%) rotate(calc(-2deg * var(--whip-dir, 1))); }
        }

        @keyframes whip-relief-word {
          0% { transform: translate(-20%, -40%) scale(0.2) rotate(-12deg); opacity: 0; }
          28% { transform: translate(3%, -62%) scale(1.25) rotate(5deg); opacity: 1; }
          100% { transform: translate(22%, -105%) scale(0.9); opacity: 0; }
        }

        @keyframes whip-relief-star {
          0% { transform: translate(-50%, -50%) scale(0) rotate(0deg); opacity: 0; }
          25% { transform: translate(-50%, -50%) scale(1.35) rotate(100deg); opacity: 1; }
          100% { transform: translate(calc(-50% + var(--burst-x)), calc(-50% + var(--burst-y))) scale(0.15) rotate(430deg); opacity: 0; }
        }

        @media (max-width: 420px) {
          .whip-relief-character-frame { border-width: 2px; border-radius: 6px; }
          .whip-relief-nameplate { bottom: -18px; padding: 2px 6px; }
        }

        @media (prefers-reduced-motion: reduce) {
          .whip-relief-shake,
          .whip-relief-target-hit,
          .whip-relief-frenzy-active { animation: none !important; }
          .whip-relief-flash,
          .whip-relief-impact-word,
          .whip-relief-star { animation-duration: 0.22s !important; }
          .whip-relief-charge-fill { transition: none !important; }
        }
      `}</style>
    </div>
  );
}
