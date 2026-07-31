import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const scoresRoot = path.join(projectRoot, 'scores')
const fontsRoot = path.join(projectRoot, 'fonts')
const configPath = path.join(projectRoot, 'config.toml')
const playbackPath = path.join(projectRoot, '.toccata_playback.json')
const previewScript = path.join(__dirname, 'preview_player.py')
const previewScorePath = path.join(os.tmpdir(), 'toccata-editor-preview-score.json')
const previewNoteScorePath = path.join(os.tmpdir(), 'toccata-editor-preview-note-score.json')

let previewProcess = null
let previewNoteProcess = null

function toWebPath(filePath) {
  return filePath.split(path.sep).join('/')
}

function listFiles(root, extension) {
  if (!fs.existsSync(root)) return []
  const files = []
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) {
        const relativePath = toWebPath(path.relative(root, fullPath))
        files.push({ name: entry.name, path: relativePath })
      }
    }
  }
  visit(root)
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

function safeJoin(root, relativePath) {
  const resolved = path.resolve(root, relativePath ?? '')
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Path is outside project root')
  }
  return resolved
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 20 * 1024 * 1024) {
        reject(new Error('Request body is too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(body ? JSON.parse(body) : {}))
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}

function stopPreviewProcess() {
  if (previewProcess && !previewProcess.killed) {
    previewProcess.kill()
  }
  previewProcess = null
}

function stopPreviewNoteProcess() {
  if (previewNoteProcess && !previewNoteProcess.killed) {
    previewNoteProcess.kill()
  }
  previewNoteProcess = null
}

function findPython() {
  const venvPython = path.join(projectRoot, '.venv', 'Scripts', 'python.exe')
  if (fs.existsSync(venvPython)) return venvPython
  return process.env.PYTHON ?? 'python'
}

function parseTomlValue(value) {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : trimmed
}

function readConfigToml() {
  const text = fs.readFileSync(configPath, 'utf8')
  const config = {}
  let section = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const sectionMatch = line.match(/^\[([^\]]+)\]$/)
    if (sectionMatch) {
      section = sectionMatch[1]
      config[section] = config[section] ?? {}
      continue
    }
    const equals = line.indexOf('=')
    if (section && equals > -1) {
      const key = line.slice(0, equals).trim()
      const value = line.slice(equals + 1).split('#')[0].trim()
      config[section][key] = parseTomlValue(value)
    }
  }
  return config
}

function formatTomlValue(value) {
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return JSON.stringify(String(value))
}

function writeConfigToml(config) {
  const sectionOrder = ['player', 'transcription', 'filter', 'normalize']
  const lines = []
  for (const section of sectionOrder) {
    if (!config[section]) continue
    lines.push(`[${section}]`)
    for (const [key, value] of Object.entries(config[section])) {
      lines.push(`${key} = ${formatTomlValue(value)}`)
    }
    lines.push('')
  }
  fs.writeFileSync(configPath, lines.join('\n'), 'utf8')
}

function toccataApiPlugin() {
  return {
    name: 'toccata-editor-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        try {
          if (req.method === 'GET' && url.pathname === '/api/scores') {
            sendJson(res, 200, { scores: listFiles(scoresRoot, '.json') })
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/fonts') {
            sendJson(res, 200, { fonts: listFiles(fontsRoot, '.sf2') })
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/score') {
            const scorePath = safeJoin(scoresRoot, url.searchParams.get('path'))
            const data = JSON.parse(fs.readFileSync(scorePath, 'utf8'))
            sendJson(res, 200, data)
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/config') {
            sendJson(res, 200, { config: readConfigToml() })
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/playback') {
            if (!fs.existsSync(playbackPath)) {
              sendJson(res, 200, { playback: null })
              return
            }
            sendJson(res, 200, { playback: JSON.parse(fs.readFileSync(playbackPath, 'utf8')) })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/config') {
            const body = await readBody(req)
            writeConfigToml(body.config ?? {})
            sendJson(res, 200, { ok: true, config: readConfigToml() })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/stop') {
            stopPreviewProcess()
            sendJson(res, 200, { ok: true })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/play') {
            const body = await readBody(req)
            const sf2Path = safeJoin(fontsRoot, body.sf2Path)
            fs.writeFileSync(previewScorePath, JSON.stringify(body.score, null, 2), 'utf8')
            stopPreviewProcess()

            previewProcess = spawn(findPython(), [
              previewScript,
              previewScorePath,
              sf2Path,
              '--start-beat',
              String(Number(body.startBeat ?? 0)),
              '--bpm',
              String(Number(body.bpm ?? body.score?.bpm ?? 120)),
            ], {
              cwd: projectRoot,
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            })

            previewProcess.stdout.on('data', (chunk) => server.config.logger.info(chunk.toString().trim()))
            previewProcess.stderr.on('data', (chunk) => server.config.logger.error(chunk.toString().trim()))
            previewProcess.on('exit', () => {
              previewProcess = null
            })

            sendJson(res, 200, { ok: true })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/note') {
            const body = await readBody(req)
            const sf2Path = safeJoin(fontsRoot, body.sf2Path)
            fs.writeFileSync(previewNoteScorePath, JSON.stringify({ bpm: 120, score: [] }), 'utf8')
            stopPreviewNoteProcess()

            previewNoteProcess = spawn(findPython(), [
              previewScript,
              previewNoteScorePath,
              sf2Path,
              '--single-note',
              String(body.note ?? 'C4'),
              '--duration',
              String(Number(body.duration ?? 0.55)),
            ], {
              cwd: projectRoot,
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            })

            previewNoteProcess.stdout.on('data', (chunk) => server.config.logger.info(chunk.toString().trim()))
            previewNoteProcess.stderr.on('data', (chunk) => server.config.logger.error(chunk.toString().trim()))
            previewNoteProcess.on('exit', () => {
              previewNoteProcess = null
            })

            sendJson(res, 200, { ok: true })
            return
          }
        } catch (error) {
          sendJson(res, 500, { error: error.message })
          return
        }
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), toccataApiPlugin()],
})
