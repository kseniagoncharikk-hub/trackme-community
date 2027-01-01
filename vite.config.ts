import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }

/**
 * The completion sound of the published site can't be redistributed with the source,
 * so it lives in a git-ignored file. Without it the build uses the bundled complete.wav.
 */
const localCompleteSound = join(root, 'src/assets/sounds/complete.local.wav')
const completeSound = existsSync(localCompleteSound) ? localCompleteSound : join(root, 'src/assets/sounds/complete.wav')

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

/**
 * Emits sw.js with the full list of built files to precache, so the app works
 * offline from the first visit. Hand-written instead of a PWA plugin: it's one
 * small file.
 */
function serviceWorker(): Plugin {
  return {
    name: 'trackme-service-worker',
    apply: 'build',
    enforce: 'post',
    buildStart() {
      this.info(`completion sound: ${relative(root, completeSound)}`)
    },
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((f) => f !== 'index.html' && !f.endsWith('.map'))
      const publicFiles = listFiles(join(root, 'public')).map((f) => relative(join(root, 'public'), f))
      const precache = ['/', ...[...built, ...publicFiles].map((f) => `/${f.split('\\').join('/')}`)].sort()
      const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 12)
      const source = readFileSync(join(root, 'sw/sw.js'), 'utf8')
        .replace('__CACHE_VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

/**
 * Serves the Vercel functions in api/ from the dev server, so the calendar
 * proxy works locally the same way it does deployed.
 */
function apiFunctions(): Plugin {
  return {
    name: 'trackme-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/calendar', (req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
          void (async () => {
            const mod = (await server.ssrLoadModule('/api/calendar.ts')) as { POST: (r: Request) => Promise<Response> }
            const headers = new Headers()
            for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value)
            const response = await mod.POST(
              new Request(`http://localhost${req.originalUrl ?? '/api/calendar'}`, {
                method: req.method,
                headers,
                body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
              }),
            )
            res.statusCode = response.status
            response.headers.forEach((value, key) => res.setHeader(key, value))
            res.end(Buffer.from(await response.arrayBuffer()))
          })().catch((error: unknown) => {
            server.config.logger.error(String(error))
            res.statusCode = 500
            res.end()
          })
        })
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, 'VITE_')
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''
  if (key && !key.startsWith('sb_publishable_')) {
    // Legacy JWT keys are allowed only if they explicitly have the anon role.
    let anon = false
    try { anon = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8')).role === 'anon' } catch { /* not an anon key */ }
    if (!anon) throw new Error('Use only the public publishable or legacy anon Supabase key in VITE_ variables.')
  }
  return {
    // Goes with feedback. A release can name its build, such as VITE_APP_VERSION=0.1.0+abc1234.
    define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(env.VITE_APP_VERSION?.trim() || version) },
    server: { host: '127.0.0.1', port: 4174, strictPort: true },
    preview: { host: '127.0.0.1', port: 4175, strictPort: true },
    plugins: [react(), tailwindcss(), serviceWorker(), apiFunctions()],
    resolve: {
      alias: {
        '@/assets/sounds/complete.wav': completeSound,
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  }
})
