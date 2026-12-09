/**
 * 高熵 traceId。本文件会被 /pure 导入，不能引用 Node 内置模块。
 * 优先 Web Crypto 的 randomUUID，其次 getRandomValues，最后用时间戳加多段随机串兜底。
 */

type WebCryptoLike = {
  randomUUID?: () => string
  getRandomValues?: (bytes: Uint8Array) => Uint8Array
}

function webCrypto(): WebCryptoLike | undefined {
  return (globalThis as { crypto?: WebCryptoLike }).crypto
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

function fallbackTraceId(): string {
  const parts = [
    Date.now().toString(16),
    Math.random().toString(16).slice(2),
    Math.random().toString(16).slice(2),
    Math.random().toString(16).slice(2),
    Math.random().toString(16).slice(2),
  ]
  return parts.join('').slice(0, 32).padEnd(32, '0')
}

/** 返回 32 位十六进制 traceId。 */
export function createTraceId(): string {
  const cryptoObj = webCrypto()
  if (typeof cryptoObj?.randomUUID === 'function') {
    return cryptoObj.randomUUID().replace(/-/g, '')
  }
  if (typeof cryptoObj?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    cryptoObj.getRandomValues(bytes)
    return bytesToHex(bytes)
  }
  return fallbackTraceId()
}
