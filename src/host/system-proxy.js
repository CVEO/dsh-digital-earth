/**
 * System proxy resolution for Windows desktop environments where tools like
 * Clash/v2ray configure WinINet Internet Settings without setting process env vars.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const PROXY_CACHE_TTL_MS = 15_000
let cachedSystemProxy = { at: 0, value: '' }

/** Normalize a raw proxy string (e.g. `127.0.0.1:7897` or `http=127.0.0.1:7890;https=...`). */
export function normalizeProxyUrl(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  let candidate = text
  if (text.includes('=') && text.includes(';')) {
    const map = new Map()
    for (const part of text.split(';')) {
      const idx = part.indexOf('=')
      if (idx > 0) map.set(part.slice(0, idx).trim().toLowerCase(), part.slice(idx + 1).trim())
    }
    candidate = map.get('https') ?? map.get('http') ?? ''
  } else if (text.includes('=')) {
    const idx = text.indexOf('=')
    const proto = text.slice(0, idx).trim().toLowerCase()
    if (proto === 'http' || proto === 'https') candidate = text.slice(idx + 1).trim()
    else return ''
  }
  if (!candidate) return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `http://${candidate}`
  }
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.href.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/** Parse Windows `reg query` output for `ProxyEnable` and `ProxyServer`. */
export function parseWindowsProxyRegistry(stdout) {
  const text = typeof stdout === 'string' ? stdout : ''
  const enableMatch = text.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i)
  if (!enableMatch || Number.parseInt(enableMatch[1], 16) === 0) return ''
  const serverMatch = text.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i)
  if (!serverMatch) return ''
  return normalizeProxyUrl(serverMatch[1])
}

/** Resolve OS/env HTTP proxy URL, falling back to Windows Internet Settings registry. */
export async function resolveSystemProxyUrl({
  env = process.env,
  platform = process.platform,
  exec = execFileAsync,
  now = Date.now,
} = {}) {
  const fromEnv =
    env.HTTPS_PROXY ||
    env.https_proxy ||
    env.HTTP_PROXY ||
    env.http_proxy ||
    env.ALL_PROXY ||
    env.all_proxy ||
    ''
  const normalizedEnv = normalizeProxyUrl(fromEnv)
  if (normalizedEnv) return normalizedEnv
  if (platform !== 'win32') return ''
  if (cachedSystemProxy.at > 0 && now() - cachedSystemProxy.at < PROXY_CACHE_TTL_MS) {
    return cachedSystemProxy.value
  }
  let detected = ''
  try {
    const { stdout } = await exec('reg', [
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    ], { windowsHide: true, timeout: 2500 })
    detected = parseWindowsProxyRegistry(stdout)
  } catch {
    detected = ''
  }
  cachedSystemProxy = { at: now(), value: detected }
  return detected
}
