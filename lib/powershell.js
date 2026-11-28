/** PowerShell 7 detection and portable provisioning. */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const PWSH_VERSION = '7.7.0'
export const RUNTIME_SEGMENTS = ['runtime', 'pwsh', PWSH_VERSION]
const ZIP_NAME = `PowerShell-${PWSH_VERSION}-win-x64.zip`
const OFFICIAL_URL = `https://github.com/PowerShell/PowerShell/releases/download/v${PWSH_VERSION}/${ZIP_NAME}`
const MIRROR_URLS = [
  `https://ghfast.top/https://github.com/PowerShell/PowerShell/releases/download/v${PWSH_VERSION}/${ZIP_NAME}`,
  `https://ghproxy.net/https://github.com/PowerShell/PowerShell/releases/download/v${PWSH_VERSION}/${ZIP_NAME}`,
]
const VERSION_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()']

export function runtimeRoot(dataDir) {
  return path.join(dataDir, ...RUNTIME_SEGMENTS)
}

export function runtimeExecutable(dataDir) {
  return path.join(runtimeRoot(dataDir), 'pwsh.exe')
}

/**
 * Make the plugin-owned portable runtime visible to the Host process. The DSH
 * pwsh executor resolves `pwsh` from `process.env.PATH` on every call, so this
 * switches the built-in tool to 7.x without elevation or a machine-wide install.
 */
export function ensureRuntimeOnPath(dataDir, env = process.env) {
  const executable = runtimeExecutable(dataDir)
  if (!fs.existsSync(executable)) return ''
  const directory = path.dirname(executable)
  const entries = String(env.PATH || '').split(';').map((item) => item.trim()).filter(Boolean)
  if (!entries.some((item) => item.toLowerCase() === directory.toLowerCase())) {
    env.PATH = [directory, ...entries].join(';')
  }
  return executable
}

export function candidatePwshPaths(env = process.env, configured = '', dataDir = '') {
  const out = []
  if (configured) out.push(configured)
  if (dataDir) out.push(runtimeExecutable(dataDir))
  const programFiles = env.ProgramFiles || 'C:\\Program Files'
  const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const localAppData = env.LOCALAPPDATA || ''
  out.push(path.join(programFiles, 'PowerShell', '7', 'pwsh.exe'))
  out.push(path.join(programFiles, 'PowerShell', '7-preview', 'pwsh.exe'))
  out.push(path.join(programFilesX86, 'PowerShell', '7', 'pwsh.exe'))
  if (localAppData) out.push(path.join(localAppData, 'Microsoft', 'WindowsApps', 'pwsh.exe'))
  for (const entry of String(env.PATH || '').split(';')) {
    const trimmed = entry.trim().replace(/^"|"$/gu, '')
    if (trimmed) out.push(path.join(trimmed, 'pwsh.exe'))
  }
  out.push(path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
  return [...new Set(out)]
}

function probe(executable) {
  if (!executable || !fs.existsSync(executable)) return null
  try {
    const result = spawnSync(executable, VERSION_ARGS, {
      encoding: 'utf8', timeout: 8000, windowsHide: true,
      env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: '1', POWERSHELL_UPDATECHECK: 'Off' },
    })
    if (result.status !== 0) return null
    const version = String(result.stdout || '').trim().split(/\r?\n/u).pop() || ''
    const major = Number(version.split('.')[0])
    if (!Number.isFinite(major)) return null
    return { path: executable, version, major, isWindowsPowerShell: /powershell\.exe$/iu.test(executable) && major < 6 }
  } catch {
    return null
  }
}

/** Detect the best available PowerShell, preferring 7+ over Windows PowerShell 5.1. */
export function detectPowerShell(options = {}) {
  const env = options.env ?? process.env
  const configured = String(options.configured ?? '')
  const dataDir = String(options.dataDir ?? '')
  const candidates = candidatePwshPaths(env, configured, dataDir)
  const probes = []
  for (const candidate of candidates) {
    const found = probe(candidate)
    if (found) probes.push(found)
  }
  const seven = probes.find((item) => item.major >= 7) || probes.find((item) => item.major >= 6)
  const fallback = probes.find((item) => item.isWindowsPowerShell)
  const selected = seven || fallback || null
  const portable = dataDir ? probes.find((item) => item.path.toLowerCase() === runtimeExecutable(dataDir).toLowerCase()) : undefined
  return {
    ok: Boolean(seven),
    installed: Boolean(seven),
    major: selected?.major ?? 0,
    version: selected?.version ?? '',
    path: selected?.path ?? '',
    source: portable ? 'portable-runtime' : seven ? 'well-known-or-path' : fallback ? 'windows-powershell-5.1' : 'missing',
    builtinWillUse: seven ? selected.path : fallback ? fallback.path : 'missing',
    runtimeDir: dataDir ? runtimeRoot(dataDir) : '',
    checkedAt: Date.now(),
    candidates: probes.map((item) => ({ path: item.path, version: item.version, major: item.major })),
    recommendation: seven
      ? `PowerShell ${selected.version} 已就绪。DSH 内置 pwsh 工具会优先解析该 7.x。`
      : '尚未找到 PowerShell 7。DSH 会退回 Windows PowerShell 5.1；请在控制台点击安装，或手动安装 PowerShell 7。',
  }
}

/** Locate winget without relying on the caller's PATH. */
export function findWinget(env = process.env) {
  const candidates = [
    path.join(env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'winget.exe'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'WindowsApps', 'winget.exe'),
  ]
  for (const candidate of candidates) if (candidate && fs.existsSync(candidate)) return candidate
  const which = spawnSync('where.exe', ['winget'], { encoding: 'utf8', timeout: 5000, windowsHide: true })
  const first = String(which.stdout || '').split(/\r?\n/u).map((line) => line.trim()).find(Boolean)
  return first || ''
}

async function downloadTo(url, file, timeoutMs) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'user-agent': 'super-dsh/1.0 (+https://github.com/)' },
  })
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} from ${url}`)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(file))
  const stat = await fsp.stat(file)
  if (stat.size < 90_000_000) throw new Error(`download too small: ${stat.size} bytes`)
}

async function extractZip(zip, destination) {
  await fsp.mkdir(destination, { recursive: true })
  const tar = spawnSync('tar.exe', ['-xf', zip, '-C', destination], { encoding: 'utf8', timeout: 300000, windowsHide: true })
  if (tar.status === 0 && fs.existsSync(path.join(destination, 'pwsh.exe'))) return
  const command = `Expand-Archive -LiteralPath '${zip.replace(/'/gu, "''")}' -DestinationPath '${destination.replace(/'/gu, "''")}' -Force`
  const powershell = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', timeout: 300000, windowsHide: true,
  })
  if (powershell.status !== 0 || !fs.existsSync(path.join(destination, 'pwsh.exe'))) {
    throw new Error(`unzip failed: ${String(tar.stderr || powershell.stderr || '').trim()}`)
  }
}

/**
 * Provision a plugin-owned portable PowerShell 7.7. It needs no administrator
 * rights and does not modify the machine PATH; only this DSH Host process gets
 * the runtime directory prepended, so the built-in pwsh executor resolves it.
 */
export async function installPowerShell(options = {}) {
  const dataDir = String(options.dataDir ?? '')
  if (!dataDir) return { ok: false, code: 'NO_DATA_DIR', output: '缺少插件数据目录。' }
  const target = runtimeRoot(dataDir)
  const executable = runtimeExecutable(dataDir)
  if (fs.existsSync(executable) && probe(executable)?.major >= 7) {
    ensureRuntimeOnPath(dataDir)
    return { ok: true, code: 'ALREADY_INSTALLED', output: `PowerShell 已安装在 ${executable}`, status: detectPowerShell({ dataDir, configured: options.configured }) }
  }
  const cacheDir = path.join(dataDir, 'runtime', 'downloads')
  const zip = path.join(cacheDir, ZIP_NAME)
  const lines = []
  try {
    if (!fs.existsSync(zip) || (await fsp.stat(zip)).size < 90_000_000) {
      await fsp.rm(zip, { force: true }).catch(() => {})
      let lastError = null
      for (const url of [OFFICIAL_URL, ...MIRROR_URLS]) {
        try {
          lines.push(`下载 ${url}`)
          await downloadTo(url, zip, Number(options.timeoutMs) || 600000)
          lastError = null
          break
        } catch (error) {
          lastError = error
          lines.push(`失败：${String(error?.message ?? error)}`)
          await fsp.rm(zip, { force: true }).catch(() => {})
        }
      }
      if (lastError) throw lastError
    }
    const tmp = `${target}.tmp-${process.pid}`
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
    lines.push(`解压到 ${target}`)
    await extractZip(zip, tmp)
    await fsp.rm(target, { recursive: true, force: true }).catch(() => {})
    await fsp.rename(tmp, target)
    await fsp.rm(zip, { force: true }).catch(() => {})
    ensureRuntimeOnPath(dataDir)
    const status = detectPowerShell({ dataDir, configured: options.configured })
    lines.push(status.ok ? `已启用 PowerShell ${status.version}` : '解压完成，但版本探测失败')
    return { ok: status.ok, code: status.ok ? 'OK' : 'PROBE_FAILED', output: lines.join('\n'), status }
  } catch (error) {
    lines.push(`便携安装失败：${String(error?.message ?? error)}`)
    // Fall back to winget, still user-initiated, for users who prefer a machine install.
    const winget = findWinget(options.env ?? process.env)
    if (!winget) {
      lines.push('找不到 winget；请手动安装 PowerShell 7。')
      return { ok: false, code: 'INSTALL_FAILED', output: lines.join('\n') }
    }
    lines.push('尝试通过 winget 安装…')
    const result = await runWingetInstall(winget, options)
    lines.push(result.output)
    await fsp.rm(zip, { force: true }).catch(() => {})
    return { ...result, output: lines.join('\n') }
  }
}

function runWingetInstall(winget, options = {}) {
  const args = [
    'install', '--id', 'Microsoft.PowerShell', '--exact', '--silent',
    '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity',
  ]
  return new Promise((resolve) => {
    const child = spawn(winget, args, {
      windowsHide: true,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let settled = false
    const append = (chunk) => {
      output += String(chunk)
      if (output.length > 24000) output = output.slice(-20000)
    }
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      resolve({ ok: false, code: 'TIMEOUT', output: `${output}\n安装超时。` })
    }, Number(options.timeoutMs) || 600000)
    timer.unref?.()
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok: false, code: 'SPAWN_FAILED', output: `${output}\n${String(error?.message ?? error)}` })
    })
    child.on('exit', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const status = detectPowerShell({ dataDir: options.dataDir, configured: options.configured })
      resolve({
        ok: status.ok,
        code: status.ok ? 'OK' : `WINGET_EXIT_${code}`,
        exitCode: code,
        output: output.trim(),
        status,
      })
    })
  })
}
