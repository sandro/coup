// coup/router.js — lightweight SPA router, hash- or history-mode
//
// Usage:
//   import { Router } from './router.js'
//
//   // Hash mode (default) — URLs look like  /#/chat/:room
//   const router = new Router(['/', '/add', '/chat/:room', '/files/*'])
//
//   // History mode — URLs look like  /chat/:room  (server must serve the
//   // SPA for every known path; used by history-mode apps e.g. astrology)
//   const router = new Router(['/chat/:room'], { mode: 'history' })
//
//   // In a component template:
//   if (router.pattern === '/chat/:room') {
//     return html`<chat-room .name=${router.params.room}></chat-room>`
//   }
//
//   // Wildcard match:
//   if (router.pattern === '/files/*') {
//     const filePath = router.params.wild  // 'a/b/c'
//   }
//
//   // Navigate (pushes history entry):
//   router.go('/chat/general')
//
//   // Replace (no history entry — good for redirects):
//   router.replace('/chat/general')
//
//   // Links — hash mode uses href="#/chat/general"; history mode uses the
//   // plain path href="/chat/general" (a click interceptor or full page
//   // load lands on it).

export class Router {
  constructor(patterns = [], { mode = 'hash' } = {}) {
    if (mode !== 'hash' && mode !== 'history') {
      throw new Error(`Router: unknown mode "${mode}" (expected "hash" or "history")`)
    }
    this._mode = mode

    this._routes = patterns.map(p => ({
      pattern: p,
      regex: this._toRegex(p),
      paramNames: this._paramNames(p),
    }))

    /** Current matched pattern (e.g. '/chat/:room') or null */
    this.pattern = null
    /** Extracted params from the current route (e.g. { room: 'general' }) */
    this.params = {}

    this._listeners = new Set()
    this._onPop = () => this._resolveAndNotify()
    if (mode === 'history') {
      window.addEventListener('popstate', this._onPop)
    } else {
      window.addEventListener('hashchange', this._onPop)
      if (!location.hash) {
        // Use replace so we don't fire a double hashchange on first load
        history.replaceState(null, '', '#/')
      }
    }
    this._resolve()
  }

  /** Current raw path without the query, normalized. Hash mode reads the
   *  hash; history mode reads the pathname. A trailing ?query is stripped so
   *  routes match on the path alone; read the query via `query`. */
  get path() {
    const raw = this._mode === 'history'
      ? (location.pathname || '/')
      : (location.hash.slice(1) || '/')
    const q = raw.indexOf('?')
    return this._normalize(q === -1 ? raw : raw.slice(0, q))
  }

  /** Query string of the current location, parsed (e.g. { q: 'hello', email: 'a@b' }).
   *  Empty when the location has no query. */
  get query() {
    const raw = this._mode === 'history'
      ? (location.search || '')
      : (location.hash.slice(1) || '/')
    const q = this._mode === 'history' ? 0 : raw.indexOf('?')
    if (this._mode === 'history') return q === 0 && raw ? Object.fromEntries(new URLSearchParams(raw)) : {}
    if (q === -1) return {}
    return Object.fromEntries(new URLSearchParams(raw.slice(q + 1)))
  }

  /** Navigate to a path (pushes history entry) */
  go(path) {
    if (this._mode === 'history') {
      // pushState doesn't fire popstate, so notify manually.
      history.pushState(null, '', path)
      this._resolveAndNotify()
    } else {
      location.hash = '#' + path
    }
  }

  /** Navigate without adding a history entry (good for redirects) */
  replace(path) {
    history.replaceState(null, '', this._mode === 'history' ? path : '#' + path)
    this._resolveAndNotify()
  }

  /** Subscribe to route changes. Returns unsubscribe function. */
  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  /** Check if a path matches the current route */
  isActive(path) {
    return this._normalize(decodeURIComponent(this.path)) ===
           this._normalize(decodeURIComponent(path))
  }

  /** Clean up */
  destroy() {
    window.removeEventListener(this._mode === 'history' ? 'popstate' : 'hashchange', this._onPop)
    this._listeners.clear()
  }

  _resolveAndNotify() {
    const prevPattern = this.pattern
    const prevParams = this.params
    this._resolve()
    // Short-circuit: don't notify if nothing changed
    if (this.pattern === prevPattern &&
        JSON.stringify(this.params) === JSON.stringify(prevParams)) {
      return
    }
    this._listeners.forEach(fn => fn())
  }

  _resolve() {
    const path = this.path
    for (const route of this._routes) {
      const m = path.match(route.regex)
      if (m) {
        this.pattern = route.pattern
        this.params = {}
        route.paramNames.forEach((name, i) => {
          this.params[name] = decodeURIComponent(m[i + 1])
        })
        return
      }
    }
    this.pattern = null
    this.params = {}
  }

  /** Normalize path: strip trailing slash, collapse double slashes */
  _normalize(path) {
    let p = path.replace(/\/\/+/g, '/')
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
    return p || '/'
  }

  /** Extract param names from a pattern (e.g. ':room' → 'room', '*' → 'wild') */
  _paramNames(pattern) {
    const names = []
    for (const seg of pattern.split('/')) {
      if (seg.startsWith(':')) names.push(seg.slice(1))
      else if (seg === '*') names.push('wild')
    }
    return names
  }

  /** Convert a route pattern to a regex, escaping literal segments */
  _toRegex(pattern) {
    const parts = pattern.split('/')
    const regexParts = parts.map(part => {
      if (part.startsWith(':')) return '([^/]+)'
      if (part === '*') return '(.*)'
      // Escape regex metacharacters in literal segments
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    return new RegExp(`^${regexParts.join('/')}$`)
  }
}
