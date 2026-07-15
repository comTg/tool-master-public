import { secureRandomString } from "@/lib/id-generator";

export interface PasswordOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
}

export interface PasswordAnalysis {
  entropy: number;
  level: "弱" | "一般" | "强" | "很强";
  risks: string[];
}

const CHARSETS = {
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789",
  symbols: "!@#$%^&*+-_=?.",
};

// 这些字符在不同字体或口头传递时容易混淆，默认排除以提高可读性。
const AMBIGUOUS = new Set("0O1Il|`");

// 常见弱口令仅用于本地启发式提示，不等同于在线泄露库查询。
const COMMON_PASSWORDS = new Set([
  "123456",
  "12345678",
  "password",
  "qwerty",
  "111111",
  "abc123",
  "password1",
  "iloveyou",
  "admin",
  "welcome",
]);

// 易读英文单词表；熵值由实际词表大小动态计算。
const PASSPHRASE_WORDS = [
  "acorn",
  "adobe",
  "anchor",
  "apple",
  "apricot",
  "arctic",
  "artist",
  "aspen",
  "atlas",
  "aurora",
  "autumn",
  "bamboo",
  "barley",
  "beacon",
  "berry",
  "birch",
  "bison",
  "blossom",
  "bluebird",
  "breeze",
  "brook",
  "butter",
  "cactus",
  "candle",
  "canyon",
  "captain",
  "caramel",
  "castle",
  "cedar",
  "cherry",
  "circle",
  "clover",
  "comet",
  "coral",
  "cosmos",
  "cotton",
  "cricket",
  "crystal",
  "daisy",
  "dawn",
  "desert",
  "dolphin",
  "dragon",
  "dreamer",
  "dune",
  "eagle",
  "echo",
  "elm",
  "ember",
  "falcon",
  "feather",
  "fern",
  "firefly",
  "flame",
  "forest",
  "fossil",
  "fox",
  "galaxy",
  "garden",
  "ginger",
  "glacier",
  "golden",
  "granite",
  "grove",
  "harbor",
  "harvest",
  "hazel",
  "heron",
  "honey",
  "horizon",
  "island",
  "jasmine",
  "jewel",
  "juniper",
  "lantern",
  "lark",
  "lavender",
  "leaf",
  "lemon",
  "lilac",
  "lunar",
  "maple",
  "marble",
  "marina",
  "meadow",
  "meteor",
  "mint",
  "mist",
  "monarch",
  "moon",
  "morning",
  "moss",
  "mountain",
  "nectar",
  "night",
  "north",
  "oasis",
  "ocean",
  "olive",
  "onyx",
  "orchid",
  "otter",
  "paper",
  "pearl",
  "pebble",
  "pepper",
  "petal",
  "phoenix",
  "pine",
  "plum",
  "prairie",
  "prism",
  "quartz",
  "quill",
  "raven",
  "reef",
  "river",
  "robin",
  "rose",
  "saffron",
  "sailor",
  "sand",
  "satin",
  "scarlet",
  "seaside",
  "shadow",
  "silver",
  "sky",
  "solstice",
  "sparrow",
  "spruce",
  "star",
  "stone",
  "summer",
  "sunrise",
  "teal",
  "thistle",
  "thunder",
  "tiger",
  "timber",
  "topaz",
  "trail",
  "tulip",
  "valley",
  "velvet",
  "violet",
  "walnut",
  "water",
  "willow",
  "winter",
  "wren",
  "zephyr",
];

function removeAmbiguous(value: string, exclude: boolean): string {
  return exclude ? [...value].filter((char) => !AMBIGUOUS.has(char)).join("") : value;
}

/** 从 0..size-1 中无偏随机选择一个下标。 */
function secureIndex(size: number): number {
  const threshold = Math.floor(256 / size) * size;
  const bytes = new Uint8Array(1);
  do crypto.getRandomValues(bytes);
  while (bytes[0] >= threshold);
  return bytes[0] % size;
}

/** 按选项构造密码字符集，返回各已启用类别，便于保证每类至少出现一次。 */
export function getPasswordCharsets(options: PasswordOptions): string[] {
  return [
    options.uppercase ? removeAmbiguous(CHARSETS.uppercase, options.excludeAmbiguous) : "",
    options.lowercase ? removeAmbiguous(CHARSETS.lowercase, options.excludeAmbiguous) : "",
    options.digits ? removeAmbiguous(CHARSETS.digits, options.excludeAmbiguous) : "",
    options.symbols ? CHARSETS.symbols : "",
  ].filter(Boolean);
}

/**
 * 生成随机密码。每个启用类别先放入一个字符，再用安全随机源洗牌，
 * 因此长度不足时会抛错，而不是悄悄降低用户选择的复杂度。
 */
export function generateReadablePassword(options: PasswordOptions): string {
  const sets = getPasswordCharsets(options);
  if (sets.length === 0) throw new Error("请至少启用一种字符类型");
  if (options.length < sets.length) throw new Error("密码长度不能小于已启用字符类型数");

  const alphabet = sets.join("");
  const chars = [
    ...sets.map((set) => secureRandomString(1, set)),
    ...secureRandomString(options.length - sets.length, alphabet),
  ];

  // Fisher-Yates 洗牌；每一步随机下标均来自密码学安全随机源。
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/** 生成由随机单词组成的可读密码短语，并返回准确的词表熵估算。 */
export function generatePassphrase(wordCount: number, separator: string): { value: string; entropy: number } {
  const count = Math.max(3, Math.min(10, Math.round(wordCount)));
  const words = Array.from({ length: count }, () => PASSPHRASE_WORDS[secureIndex(PASSPHRASE_WORDS.length)]);
  return {
    value: words.join(separator),
    entropy: count * Math.log2(PASSPHRASE_WORDS.length),
  };
}

/** 以可用字符集规模估算随机密码熵；非随机人工密码仅能作为上限参考。 */
export function estimatePasswordEntropy(value: string): number {
  if (!value) return 0;
  let pool = 0;
  if (/[a-z]/.test(value)) pool += 26;
  if (/[A-Z]/.test(value)) pool += 26;
  if (/\d/.test(value)) pool += 10;
  if (/[^A-Za-z0-9]/.test(value)) pool += 33;
  return pool > 0 ? value.length * Math.log2(pool) : 0;
}

function hasSimpleSequence(value: string): boolean {
  const lowered = value.toLowerCase();
  const sequences = ["0123456789", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl"];
  return sequences.some((sequence) => {
    const reversed = [...sequence].reverse().join("");
    return [sequence, reversed].some((candidate) =>
      Array.from({ length: candidate.length - 2 }, (_, index) => candidate.slice(index, index + 3)).some((part) =>
        lowered.includes(part),
      ),
    );
  });
}

/**
 * 本地强度检测。它不会将密码送往泄露库；遇到常见词、重复或顺序模式时主动降级提示。
 * entropyOverride 用于密码短语，避免把自然语言单词误当成独立随机字符。
 */
export function analyzePassword(value: string, entropyOverride?: number): PasswordAnalysis {
  const risks: string[] = [];
  const normalized = value.trim().toLowerCase();
  let entropy = entropyOverride ?? estimatePasswordEntropy(value);

  if (value.length > 0 && value.length < 12) risks.push("长度不足 12 位，建议增加长度。");
  if (COMMON_PASSWORDS.has(normalized)) {
    risks.push("这是极常见密码，极可能已出现在泄露字典中。");
    entropy = 0;
  }
  if (/(.)\1{2,}/.test(value)) {
    risks.push("包含连续重复字符，容易被猜测。");
    entropy = Math.max(0, entropy - 18);
  }
  if (hasSimpleSequence(value)) {
    risks.push("包含常见键盘或递增顺序。");
    entropy = Math.max(0, entropy - 20);
  }
  if (/\b(19|20)\d{2}\b/.test(value)) risks.push("包含年份；个人信息会降低实际安全性。");
  if (risks.length === 0 && value) risks.push("未发现常见弱模式；仍请确保每个网站使用不同密码。");

  const level = entropy < 28 ? "弱" : entropy < 50 ? "一般" : entropy < 80 ? "强" : "很强";
  return { entropy, level, risks };
}
