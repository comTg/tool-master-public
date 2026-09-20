// IPv4 / IPv6 CIDR 计算：地址统一用 BigInt 表示，避免 IPv6 另写一套容易出错的整数逻辑。

export type IpVersion = 4 | 6

export interface IpAddress {
  version: IpVersion
  value: bigint
}

export interface CidrBlock extends IpAddress {
  prefix: number
}

export interface SubnetInfo {
  cidr: CidrBlock
  network: IpAddress
  lastAddress: IpAddress
  firstHost: IpAddress
  lastHost: IpAddress
  hostCount: bigint
  totalCount: bigint
  netmask: IpAddress
  wildcardMask: IpAddress | null
  integerStart: bigint
  integerEnd: bigint
}

export class IpSubnetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "IpSubnetError"
  }
}

function bits(version: IpVersion): number {
  return version === 4 ? 32 : 128
}

function maxValue(version: IpVersion): bigint {
  return (1n << BigInt(bits(version))) - 1n
}

function parseIpv4(input: string): bigint {
  const parts = input.split(".")
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    throw new IpSubnetError("IPv4 必须由 4 段 0~255 的十进制数字组成")
  }
  let value = 0n
  for (const part of parts) {
    const octet = Number(part)
    if (octet > 255) throw new IpSubnetError("IPv4 每段不能超过 255")
    value = (value << 8n) | BigInt(octet)
  }
  return value
}

function parseIpv6GroupList(part: string): number[] {
  if (!part) return []
  const groups = part.split(":")
  return groups.map((group) => {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) throw new IpSubnetError("IPv6 十六进制分组无效")
    return Number.parseInt(group, 16)
  })
}

function parseIpv6(input: string): bigint {
  const pieces = input.split("::")
  if (pieces.length > 2) throw new IpSubnetError("IPv6 最多只能出现一个 ::")

  const parseSide = (side: string): number[] => {
    if (!side) return []
    const tokens = side.split(":")
    const result: number[] = []
    tokens.forEach((token, index) => {
      if (token.includes(".")) {
        if (index !== tokens.length - 1) throw new IpSubnetError("IPv4 混合写法必须位于 IPv6 末尾")
        const ipv4 = parseIpv4(token)
        result.push(Number((ipv4 >> 16n) & 0xffffn), Number(ipv4 & 0xffffn))
      } else {
        result.push(...parseIpv6GroupList(token))
      }
    })
    return result
  }

  const hasCompression = pieces.length === 2
  const left = parseSide(pieces[0])
  const right = hasCompression ? parseSide(pieces[1]) : []
  const total = left.length + right.length
  if (hasCompression) {
    if (total >= 8) throw new IpSubnetError(":: 必须至少压缩一个 IPv6 分组")
  } else {
    if (total !== 8) throw new IpSubnetError("完整 IPv6 必须正好包含 8 个分组")
  }
  const groups = hasCompression
    ? [...left, ...Array(8 - total).fill(0), ...right]
    : left

  let value = 0n
  for (const group of groups) value = (value << 16n) | BigInt(group)
  return value
}

/** 解析单个 IP，支持 IPv4-mapped IPv6（例如 ::ffff:192.0.2.1）。 */
export function parseIpAddress(input: string): IpAddress {
  const value = input.trim()
  if (!value) throw new IpSubnetError("请输入 IP 地址")
  if (value.includes(".") && !value.includes(":")) return { version: 4, value: parseIpv4(value) }
  return { version: 6, value: parseIpv6(value) }
}

/** 解析 CIDR；前缀长度缺失、越界和 IP/CIDR 版本混用都会明确报错。 */
export function parseCidr(input: string): CidrBlock {
  const parts = input.trim().split("/")
  if (parts.length !== 2 || !/^\d+$/.test(parts[1])) throw new IpSubnetError("CIDR 应写成 address/prefix，例如 192.168.1.0/24")
  const address = parseIpAddress(parts[0])
  const prefix = Number(parts[1])
  if (prefix < 0 || prefix > bits(address.version)) {
    throw new IpSubnetError(`${address.version === 4 ? "IPv4" : "IPv6"} 前缀必须在 0~${bits(address.version)} 之间`)
  }
  return { ...address, prefix, value: networkValue(address.value, address.version, prefix) }
}

function maskValue(version: IpVersion, prefix: number): bigint {
  const totalBits = bits(version)
  if (prefix === 0) return 0n
  return maxValue(version) ^ ((1n << BigInt(totalBits - prefix)) - 1n)
}

function networkValue(value: bigint, version: IpVersion, prefix: number): bigint {
  return value & maskValue(version, prefix)
}

function address(version: IpVersion, value: bigint): IpAddress {
  return { version, value }
}

function formatIpv4(value: bigint): string {
  return [24n, 16n, 8n, 0n].map((shift) => String(Number((value >> shift) & 255n))).join(".")
}

/** RFC 5952 风格输出：只压缩最长且长度至少为 2 的零段，平局取最左侧。 */
function formatIpv6(value: bigint): string {
  const groups: number[] = []
  for (let shift = 112n; shift >= 0n; shift -= 16n) groups.push(Number((value >> shift) & 0xffffn))

  let bestStart = -1
  let bestLength = 0
  for (let start = 0; start < 8; ) {
    if (groups[start] !== 0) {
      start++
      continue
    }
    let end = start
    while (end < 8 && groups[end] === 0) end++
    if (end - start > bestLength && end - start >= 2) {
      bestStart = start
      bestLength = end - start
    }
    start = end
  }

  if (bestStart === 0 && bestLength === 8) return "::"
  const left = groups.slice(0, bestStart).map((group) => group.toString(16))
  const right = groups.slice(bestStart + bestLength).map((group) => group.toString(16))
  if (bestStart === 0) return `::${right.join(":")}`
  if (bestStart + bestLength === 8) return `${left.join(":")}::`
  if (bestStart >= 0) return `${left.join(":")}::${right.join(":")}`
  return groups.map((group) => group.toString(16)).join(":")
}

export function formatIp(input: IpAddress): string {
  return input.version === 4 ? formatIpv4(input.value) : formatIpv6(input.value)
}

export function formatCidr(input: CidrBlock): string {
  return `${formatIp(input)}/${input.prefix}`
}

export function prefixMask(version: IpVersion, prefix: number): IpAddress {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits(version)) throw new IpSubnetError("前缀长度越界")
  return address(version, maskValue(version, prefix))
}

export function analyzeCidr(input: string | CidrBlock): SubnetInfo {
  const cidr = typeof input === "string" ? parseCidr(input) : input
  const totalCount = 1n << BigInt(bits(cidr.version) - cidr.prefix)
  const network = address(cidr.version, cidr.value)
  const lastAddress = address(cidr.version, cidr.value + totalCount - 1n)
  const isV4 = cidr.version === 4
  const hostCount = isV4
    ? cidr.prefix >= 31
      ? totalCount // /31 两端都可用，/32 只有一个地址。
      : totalCount - 2n
    : totalCount // IPv6 没有 IPv4 意义上的广播地址。
  const firstHost = isV4 && cidr.prefix < 31 ? address(4, cidr.value + 1n) : network
  const lastHost = isV4 && cidr.prefix < 31 ? address(4, lastAddress.value - 1n) : lastAddress
  const wildcardMask = isV4 ? address(4, maxValue(4) ^ maskValue(4, cidr.prefix)) : null
  return {
    cidr,
    network,
    lastAddress,
    firstHost,
    lastHost,
    hostCount,
    totalCount,
    netmask: prefixMask(cidr.version, cidr.prefix),
    wildcardMask,
    integerStart: cidr.value,
    integerEnd: lastAddress.value,
  }
}

/** 按目标前缀切分；/31、/32 和 IPv6 的行为与普通 CIDR 一致。 */
export function splitCidr(input: string | CidrBlock, targetPrefix: number): CidrBlock[] {
  const source = typeof input === "string" ? parseCidr(input) : input
  const totalBits = bits(source.version)
  if (!Number.isInteger(targetPrefix) || targetPrefix < source.prefix || targetPrefix > totalBits) {
    throw new IpSubnetError(`目标前缀必须在 ${source.prefix}~${totalBits} 之间`)
  }
  const count = 1 << (targetPrefix - source.prefix)
  if (count > 4096) throw new IpSubnetError("为避免一次生成过多结果，最多切分为 4096 个子网")
  const size = 1n << BigInt(totalBits - targetPrefix)
  return Array.from({ length: count }, (_, index) => ({
    version: source.version,
    value: source.value + BigInt(index) * size,
    prefix: targetPrefix,
  }))
}

/** 按数量切分，仅接受 2 的幂，避免产生大小不等或无法表达的 CIDR。 */
export function splitCidrByCount(input: string | CidrBlock, count: number): CidrBlock[] {
  if (!Number.isInteger(count) || count < 1 || count > 4096 || (count & (count - 1)) !== 0) {
    throw new IpSubnetError("子网数量必须是 1~4096 之间的 2 的幂")
  }
  const source = typeof input === "string" ? parseCidr(input) : input
  const extraBits = Math.log2(count)
  return splitCidr(source, source.prefix + extraBits)
}

export function containsIp(cidrInput: string | CidrBlock, ipInput: string | IpAddress): boolean {
  const cidr = typeof cidrInput === "string" ? parseCidr(cidrInput) : cidrInput
  const ip = typeof ipInput === "string" ? parseIpAddress(ipInput) : ipInput
  return cidr.version === ip.version && networkValue(ip.value, ip.version, cidr.prefix) === cidr.value
}

function compareCidrs(a: CidrBlock, b: CidrBlock): number {
  if (a.version !== b.version) return a.version - b.version
  if (a.value !== b.value) return a.value < b.value ? -1 : 1
  return a.prefix - b.prefix
}

function canMerge(a: CidrBlock, b: CidrBlock): boolean {
  if (a.version !== b.version || a.prefix !== b.prefix || a.prefix === 0) return false
  if (networkValue(a.value, a.version, a.prefix - 1) !== networkValue(b.value, b.version, b.prefix - 1)) return false
  const size = 1n << BigInt(bits(a.version) - a.prefix)
  return b.value === a.value + size
}

/** 合并去重并反复折叠相邻兄弟网段，输入中包含父网段时会移除被覆盖的子网段。 */
export function mergeCidrs(inputs: Array<string | CidrBlock>): CidrBlock[] {
  const parsed = inputs.map((input) => (typeof input === "string" ? parseCidr(input) : input))
  const deduped = parsed
    .filter((cidr, index, all) => all.findIndex((other) => other.version === cidr.version && other.prefix === cidr.prefix && other.value === cidr.value) === index)
    .sort((a, b) => a.prefix - b.prefix || compareCidrs(a, b))
  const kept: CidrBlock[] = []
  for (const cidr of deduped) {
    if (!kept.some((parent) => parent.version === cidr.version && parent.prefix <= cidr.prefix && containsIp(parent, cidr))) {
      kept.push(cidr)
    }
  }

  let changed = true
  let result = kept.sort(compareCidrs)
  while (changed) {
    changed = false
    const next: CidrBlock[] = []
    for (const cidr of result) {
      const previous = next[next.length - 1]
      if (previous && canMerge(previous, cidr)) {
        next[next.length - 1] = {
          version: previous.version,
          value: networkValue(previous.value, previous.version, previous.prefix - 1),
          prefix: previous.prefix - 1,
        }
        changed = true
      } else {
        next.push(cidr)
      }
    }
    result = next.sort(compareCidrs)
  }
  return result
}

export function integerRangeText(info: SubnetInfo): string {
  return `${info.integerStart.toString()} ~ ${info.integerEnd.toString()}`
}
