/**
 * Fake Cordis context + HTTP bridge for the readkit demo recorder.
 *
 * This is the *only* host shell that is faked. The readkit plugin itself
 * (`index.js`, `learning.js`, its API routes and `client.js`) is the real
 * implementation from the repository.
 *
 * Route dispatch mirrors DSH: exact handler routes first, then exact
 * resources, then the longest matching prefix. Static demo files are served
 * from an explicit allow-list; nothing outside the demo assets is reachable.
 */
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export function createFakeCtx(options = {}) {
  const { services = null } = options
  const routes = []
  const tools = []
  const effects = []
  const registeredSkills = []
  const ctx = {
    tools: {
      register(tool) {
        tools.push(tool)
      },
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    skills: {
      register(skill) {
        registeredSkills.push(skill)
      },
    },
    get: (name) => services.get(name),
  }
  return { ctx, routes, tools, effects, registeredSkills }
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
}

async function serveStatic(req, res, pathname, staticMap) {
  if (pathname === '/favicon.ico') {
    res.writeHead(204)
    res.end()
    return true
  }
  const file = staticMap[pathname]
  if (!file) return false
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    res.end()
    return true
  }
  try {
    const body = await readFile(file)
    res.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': body.length,
      'cache-control': 'no-store',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch (error) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end(`static file not found (${error?.code ?? error})`)
  }
  return true
}

export async function startBridge(routes, options = {}) {
  const exact = new Map()
  const prefixes = []
  for (const route of routes) {
    if (route.kind === 'exact') exact.set(route.path, route)
    else if (route.kind === 'prefix') prefixes.push(route)
  }
  prefixes.sort((a, b) => b.path.length - a.path.length)
  const staticMap = options.staticMap ?? {}
  const requestObserver = options.requestObserver
  const learningObserver = options.learningObserver

  const server = http.createServer(async (req, res) => {
    try {
      const target = new URL(req.url ?? '/', 'http://demo.invalid')
      const pathname = target.pathname
      if (requestObserver) requestObserver(req.method, target)
      if (staticMap && await serveStatic(req, res, pathname, staticMap)) return

      const exactRoute = exact.get(pathname)
      if (exactRoute?.handler) {
        if (learningObserver) learningObserver(req.method, target)
        await exactRoute.handler(req, res)
        return
      }
      if (exactRoute?.resource) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { allow: 'GET, HEAD' })
          res.end()
          return
        }
      }
      let match = exactRoute
      if (!match) {
        for (const prefix of prefixes) {
          if (pathname === prefix.path || pathname.startsWith(`${prefix.path}/`)) {
            match = prefix
            break
          }
        }
      }
      if (!match) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
        return
      }
      if (typeof match.handler === 'function' && !match.resource) {
        if (learningObserver) learningObserver(req.method, target)
        await match.handler(req, res)
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' })
        res.end()
        return
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item !== undefined) headers.append(name, item)
        }
      }
      const request = new Request(target, { method: req.method, headers })
      const response = await match.resource(request)
      if (!(response instanceof Response)) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('route resource did not return a Response')
        return
      }
      const responseHeaders = Object.fromEntries(response.headers)
      res.writeHead(response.status, responseHeaders)
      if (req.method === 'HEAD' || response.body === null) {
        res.end()
        return
      }
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end(String(error?.stack ?? error))
      } else {
        try { res.end() } catch { /* already gone */ }
      }
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const origin = `http://127.0.0.1:${address.port}`
  return {
    server,
    origin,
    port: address.port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/** Load the real readkit-dsh/index.js and call apply with a fake ctx. */
export async function loadHostPlugin(indexUrl, library, extraConfig = {}, options = {}) {
  const mod = await import(indexUrl)
  if (typeof mod.apply !== 'function') {
    throw new Error('readkit-dsh/index.js must export apply(ctx, config)')
  }
  const fake = createFakeCtx({ services: options.services })
  mod.apply(fake.ctx, { library, root: options.root, python: options.python, ...extraConfig })
  return { mod, ...fake }
}

/** Minimal JSON HTTP client used for cache warm-up and assertions. */
export function createHttpClient(origin) {
  async function request(method, pathAndQuery, init = {}) {
    const { headers = {}, body } = init
    const response = await fetch(origin + pathAndQuery, {
      method,
      headers,
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    })
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* non-JSON response */ }
    return { status: response.status, text, body: json }
  }
  return {
    request,
    get: (p) => request('GET', p),
    del: (p) => request('DELETE', p),
    postJson: (p, value) => request('POST', p, {
      headers: { 'content-type': 'application/json' },
      body: value,
    }),
  }
}
