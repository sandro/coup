// coup - a web component library that puts you in control of the render loop
// Uses lit-html for efficient tagged template rendering + diffing
// Zero build, zero shadow DOM, zero magic renders you didn't ask for
//
// Rendering model: manual this.render(). Props auto-render via _scheduleRender.
// All other state changes require explicit this.render() calls.

import { render as litRender, html, svg, nothing } from 'lit-html'
import { repeat } from 'lit-html/directives/repeat.js'
import { live } from 'lit-html/directives/live.js'

// `live` is re-exported because lit-html's default dirty-check compares against
// the value it last *committed*, not what is actually in the DOM. A user typing
// in an <input> changes the DOM without lit knowing, so re-rendering the value
// the user typed over is a no-op and the edit sticks. Bind form controls whose
// value your code rewrites (format, reset, revert) with .value=${live(x)}.
export { html, svg, nothing, repeat, live, shallowEqual }

// --- Shallow equality for arrays and plain objects ---
// Prevents re-renders when a parent passes a new array/object reference
// that contains the same data (e.g. .filter(), .map() with no changes, { ...same }).

function shallowEqual(a, b) {
  if (a === b) return true
  if (a == null || b == null) return false
  if (typeof a !== 'object' || typeof b !== 'object') return false

  const aIsArray = Array.isArray(a)
  const bIsArray = Array.isArray(b)
  if (aIsArray !== bIsArray) return false

  if (aIsArray) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false
    }
    return true
  }

  // Plain objects only — skip class instances, DOM nodes, etc.
  const aProto = Object.getPrototypeOf(a)
  if (aProto !== Object.prototype && aProto !== null) return false
  if (Object.getPrototypeOf(b) !== aProto) return false

  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false
  }
  return true
}

// --- Debug mode ---
// Set CoupElement.debug = true to enable dev warnings.
// Zero cost when off — all checks are gated behind the flag.

let _debug = false
let _traceRenders = false  // true when debug === 'trace'

function warn(tag, msg, ...args) {
  if (_debug) console.warn(`[coup] <${tag}> ${msg}`, ...args)
}

// --- Debug: render monitor ---
// coup re-renders a whole component, which makes a cheap leaf and an expensive
// ancestor behave very differently under the same update. A value that ticks on
// a timer is nearly free inside a small component and costly inside the app
// shell. That asymmetry is the framework's main performance trap, so debug mode
// measures it rather than leaving you to spot it in the log.
//
// Tracked per tag: render count, wall time, and which store keys were being
// written when the render happened. Store.set records the keys whose value
// actually changed, and any render scheduled during that notify is credited to
// them — so a storm names the writer, not the victim. Renders not caused by a
// store write (props, explicit render()) are recorded with no cause, and the
// storm summary reports only the keys seen inside the offending window.
//
// Console API (debug mode only):
//   __coupRenders()      table of tag / renders / total ms / max ms / driving keys
//   __coupStoreWrites()  recent store writes, newest last
//   __coupResetRenders() clear tallies

// Renders/sec for one tag before the alarm trips. Renders are meant to be rare
// and explainable; sustained bursts mean a continuously-changing value is
// reaching a component that should not redraw for it.
const STORM_RENDERS = 25
const STORM_WINDOW_MS = 1000
const STORM_COOLDOWN_MS = 5000
const WRITE_LOG_MAX = 200

function now() {
  return (typeof performance !== 'undefined' && performance.now)
    ? performance.now()
    : Date.now()
}

const _renderStats = new Map()
const _storeWrites = []
const _stormWarned = new Map()
// Keys being written by the Store.set currently notifying subscribers. Renders
// scheduled synchronously during a notify are attributed to these.
let _writingKeys = null

function _statFor(tag) {
  let s = _renderStats.get(tag)
  if (!s) {
    // count/totalMs/maxMs/keys are lifetime totals, for __coupRenders().
    // recent[] is the rolling STORM_WINDOW_MS of {t, ms, keys}, and the storm
    // warning reports only from it — a warning must describe the burst that
    // just happened, not everything the tag has ever done.
    s = { count: 0, totalMs: 0, maxMs: 0, keys: new Map(), recent: [] }
    _renderStats.set(tag, s)
  }
  return s
}

function _recordStoreWrite(changed, unchanged) {
  _storeWrites.push({ t: now(), keys: changed, noop: unchanged })
  if (_storeWrites.length > WRITE_LOG_MAX) _storeWrites.shift()
}

function _recordRender(tag, ms, cause) {
  const s = _statFor(tag)
  const t = now()
  s.count++
  s.totalMs += ms
  if (ms > s.maxMs) s.maxMs = ms
  if (cause) for (const k of cause) s.keys.set(k, (s.keys.get(k) || 0) + 1)

  s.recent.push({ t, ms, keys: cause })
  const cutoff = t - STORM_WINDOW_MS
  while (s.recent.length && s.recent[0].t < cutoff) s.recent.shift()
  if (s.recent.length <= STORM_RENDERS) return

  // performance.now() starts near 0, so a "never warned" sentinel of 0 would
  // read as "warned at page load" and swallow every storm during the first
  // STORM_COOLDOWN_MS of a page — exactly when startup storms happen.
  const last = _stormWarned.has(tag) ? _stormWarned.get(tag) : -Infinity
  if (t - last < STORM_COOLDOWN_MS) return
  _stormWarned.set(tag, t)

  // Summarise the window only: which keys drove *these* renders, and the worst
  // render among them. Lifetime figures would blame a key that went quiet.
  const windowKeys = new Map()
  let windowMax = 0
  for (const r of s.recent) {
    if (r.ms > windowMax) windowMax = r.ms
    if (r.keys) for (const k of r.keys) windowKeys.set(k, (windowKeys.get(k) || 0) + 1)
  }
  const culprits = _topKeys(windowKeys, 5)
  console.warn(
    `[coup] render storm: <${tag}> rendered ${s.recent.length}x in the last ` +
    `${STORM_WINDOW_MS}ms (${windowMax.toFixed(1)}ms worst render). ` +
    (culprits.length
      ? `Store keys written nearby: ${culprits.join(', ')}. `
      : 'No store writes involved, so this is props or explicit render() calls. ') +
    'If one value changes continuously (a timer, a drag, a stream), write it to ' +
    'the DOM directly and commit to the store once when it settles.',
  )
}

function _topKeys(map, n) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, c]) => `${k}(${c})`)
}

// Format the cause (an array of store keys) for a one-line render log.
function _formatCause(keys) {
  return keys.length ? keys.join(', ') : 'no store write'
}

// Trace only the first render of a burst. If this tag rendered within the last
// STORM_WINDOW_MS the burst is ongoing, so skip the (expensive, repetitive)
// stack trace; once it goes quiet for a window the next render traces again.
function _shouldTraceRender(tag) {
  const s = _renderStats.get(tag)
  if (!s || !s.recent.length) return true
  return now() - s.recent[s.recent.length - 1].t >= STORM_WINDOW_MS
}

function _installDebugConsoleAPI() {
  if (typeof window === 'undefined' || window.__coupRenders) return
  window.__coupRenders = () => {
    const rows = [...
      _renderStats.entries()]
      .sort((a, b) => b[1].totalMs - a[1].totalMs)
      .map(([tag, s]) => ({
        tag,
        renders: s.count,
        'total ms': +s.totalMs.toFixed(1),
        'max ms': +s.maxMs.toFixed(1),
        'avg ms': +(s.totalMs / s.count).toFixed(2),
        'driven by': _topKeys(s.keys, 3).join(', ') || '-',
      }))
    if (console.table) console.table(rows)
    return rows
  }
  window.__coupStoreWrites = () => _storeWrites.slice()
  window.__coupResetRenders = () => {
    _renderStats.clear()
    _stormWarned.clear()
    _storeWrites.length = 0
  }
}

// --- Debug: error overlay ---
// Shows template errors visually when debug mode is on.
// Plain DOM — no lit-html, no coup — so it can't fail the same way.

let _overlay = null

function showErrorOverlay(tag, err) {
  if (!_overlay) {
    _overlay = document.createElement('div')
    _overlay.id = 'coup-error-overlay'
    _overlay.style.cssText = `
      position:fixed; inset:0; z-index:99999;
      background:rgba(0,0,0,0.85); color:#f8f8f8;
      font-family:'SF Mono',monospace; font-size:13px;
      padding:2rem; overflow:auto;
    `
    const close = document.createElement('button')
    close.textContent = '× Dismiss'
    close.style.cssText = `
      position:fixed; top:1rem; right:1.5rem; z-index:100000;
      background:none; border:1px solid #666; color:#ccc;
      font:inherit; padding:0.3rem 0.8rem; border-radius:4px; cursor:pointer;
    `
    close.onclick = () => { _overlay.remove(); _overlay = null }
    _overlay.appendChild(close)
  }
  const entry = document.createElement('div')
  entry.style.cssText = 'margin-top:1.5rem;'
  entry.innerHTML = `
    <div style="color:#ff6b6b;font-size:15px;font-weight:600;margin-bottom:0.5rem">
      &lt;${tag}&gt; template() error
    </div>
    <div style="color:#ffa07a;margin-bottom:0.75rem">${esc(err.message)}</div>
    <pre style="color:#888;white-space:pre-wrap;font-size:12px;line-height:1.5;margin:0">${esc(err.stack || '')}</pre>
  `
  _overlay.appendChild(entry)
  if (!_overlay.parentNode) document.body.appendChild(_overlay)
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const RESERVED = new Set([
  'template', 'render', 'connected', 'disconnected',
  'firstUpdated', 'updated', 'propsChanged',
  'storeChanged', 'emit', '$', '$$',
])

// --- Store: lightweight observable state ---

export class Store {
  constructor(initial = {}) {
    this._state = initial
    this._listeners = new Set()
  }

  /** Current state (read-only — use set() to update) */
  get state() {
    return this._state
  }

  /**
   * Update state. Accepts an object (shallow-merged) or a function
   * that receives the current state and returns updates.
   *
   *   store.set({ count: 1 })
   *   store.set(s => ({ count: s.count + 1 }))
   */
  set(updater) {
    const updates = typeof updater === 'function'
      ? updater(this._state)
      : updater

    if (!_debug) {
      this._state = { ...this._state, ...updates }
      this._listeners.forEach(fn => fn(this._state))
      return
    }

    // Debug mode: record which keys actually changed value, and attribute any
    // render scheduled during this notify to them. A key written with the value
    // it already holds still notifies and still re-renders — worth seeing, so
    // it is logged separately as a no-op write rather than dropped.
    const prev = this._state
    const changed = []
    const noop = []
    for (const k in updates) {
      (Object.is(prev[k], updates[k]) ? noop : changed).push(k)
    }
    _recordStoreWrite(changed, noop)

    this._state = { ...prev, ...updates }
    const outer = _writingKeys
    _writingKeys = changed
    try {
      this._listeners.forEach(fn => fn(this._state))
    } finally {
      _writingKeys = outer
    }
  }

  /**
   * Subscribe to state changes. Returns an unsubscribe function.
   *
   *   const unsub = store.subscribe(state => console.log(state))
   *   unsub() // stop listening
   */
  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }
}

export class CoupElement extends HTMLElement {
  _props = {}
  _propChanges = null
  _propChangePending = false
  _renderPending = false
  _rendering = false
  _connected = false
  _renderCause = null  // debug only: store keys that scheduled the pending render

  // Enable debug mode for all components.
  //   false    off
  //   true     warnings, render monitor, a cheap one-line render log
  //   'trace'  everything above, plus a stack trace per render
  // 'trace' is a strict superset of true, so debug stays truthy for every
  // gated check and only the trace path reads the level. Stack traces are their
  // own level because console.trace formats a full stack every render (~25us)
  // and drowns a storm in identical stacks; when on, the trace is coalesced to
  // the first render of a burst (see _shouldTraceRender).
  static set debug(val) {
    _debug = val
    _traceRenders = val === 'trace'
    if (val) _installDebugConsoleAPI()
  }
  static get debug() { return _debug }

  constructor() {
    super()
    this._setupProps()
  }

  // --- Registration ---

  static define() {
    const tag = this.tag
    if (!tag) {
      throw new Error(`${this.name} must have a static 'tag' property`)
    }
    if (customElements.get(tag)) return
    customElements.define(tag, this)
  }

  // --- Attrs: HTML attributes mapped to props ---
  // static attrs = { id: String, count: Number, disabled: Boolean }
  //
  // Generates observedAttributes automatically. When an HTML attribute changes,
  // the value is coerced to the declared type and set as a prop (triggering
  // auto-re-render).
  //
  // Type coercion:
  //   String  → value as-is (null becomes undefined)
  //   Number  → Number(value)
  //   Boolean → attribute present = true, absent = false

  static get observedAttributes() {
    return this.attrs ? Object.keys(this.attrs) : []
  }

  attributeChangedCallback(name, oldValue, newValue) {
    const attrs = this.constructor.attrs
    if (!attrs || !(name in attrs)) return

    const type = attrs[name]
    let val
    if (type === Boolean) {
      val = newValue !== null
    } else if (type === Number) {
      val = newValue === null ? undefined : Number(newValue)
    } else {
      val = newValue === null ? undefined : newValue
    }

    if (this._props.hasOwnProperty(name)) {
      this[name] = val
    } else {
      this._attrs = this._attrs || {}
      const old = this._attrs[name]
      if (old !== val) {
        this._attrs[name] = val
        this._scheduleRender()
      }
    }
  }

  // --- Props: auto-generated getters/setters with auto-render ---

  _setupProps() {
    const props = this.constructor.props
    if (!props) return

    // Support both object and array forms:
    //   static props = { name: String, count: Number }
    //   static props = ['name', 'count']
    const entries = Array.isArray(props)
      ? props.map(name => [name, String])
      : Object.entries(props)

    for (const [name, _type] of entries) {
      if (_debug && RESERVED.has(name)) {
        warn(this.constructor.tag, `prop "${name}" shadows a CoupElement method — pick a different name`)
      }
      this._props[name] = undefined

      Object.defineProperty(this, name, {
        get() {
          return this._props[name]
        },
        set(val) {
          const old = this._props[name]
          if (!shallowEqual(old, val)) {
            if (_debug && val !== null && typeof val === 'object') {
              const p = Object.getPrototypeOf(val)
              if (Array.isArray(val) || p === Object.prototype || p === null) Object.freeze(val)
            }
            this._props[name] = val

            this._scheduleRender()
            if (this._connected && this.propsChanged) {
              // Batch prop changes — fire once after all props are set
              // in a single render pass (lit-html sets .a, .b, .c sequentially)
              if (!this._propChanges) this._propChanges = {}
              this._propChanges[name] = { old, new: val }
              if (!this._propChangePending) {
                this._propChangePending = true
                queueMicrotask(() => {
                  const changes = this._propChanges
                  this._propChanges = null
                  this._propChangePending = false
                  this.propsChanged(changes)
                })
              }
            }
          }
        },
        enumerable: true,
        configurable: true,
      })
    }
  }

  // --- Microtask-batched rendering ---

  _scheduleRender() {
    if (!this._connected) return
    // Renders are batched to a microtask, so by the time _applyRender runs the
    // store write that caused it has long returned. Capture the cause here,
    // while we are still inside the notify, and keep the first one: that is the
    // write that actually scheduled this render.
    if (_debug && _writingKeys && !this._renderCause) this._renderCause = _writingKeys
    if (this._renderPending) return
    this._renderPending = true
    queueMicrotask(() => {
      if (!this._renderPending) return  // already rendered (e.g. manual render() call)
      this._renderPending = false
      if (this._connected) {
        this._applyRender()
      }
    })
  }

  _applyRender() {
    if (this._rendering) return
    this._rendering = true
    this._renderPending = false  // clear so scheduled microtask is a no-op
    let _t0 = 0
    let _cause = null
    if (_debug) {
      _cause = this._renderCause || _writingKeys
      this._renderCause = null
      const tag = this.constructor.tag
      const why = _cause ? ` (${_formatCause(_cause)})` : ''
      if (_traceRenders && _shouldTraceRender(tag)) {
        console.groupCollapsed(`[coup] <${tag}> render${why}`)
        console.trace()
        console.groupEnd()
      } else {
        console.debug(`[coup] <${tag}> render${why}`)
      }
      _t0 = now()
    }
    let ok = false
    try {
      const result = this.template()
      if (_debug && result === undefined) {
        warn(this.constructor.tag, 'template() returned undefined. Did you forget to return html`...`?')
      }
      litRender(result, this)
      ok = true
    } catch (err) {
      console.error(`[coup] <${this.constructor.tag}> template() error:`, err)
      if (_debug) showErrorOverlay(this.constructor.tag, err)
    } finally {
      this._rendering = false
      // Measured before updated(), so the number is the component's own render
      // cost and not whatever a post-render hook decides to do.
      if (_debug) _recordRender(this.constructor.tag, now() - _t0, _cause)
    }
    // Post-render hooks — only fire on successful render
    if (ok) {
      if (!this._firstUpdated) {
        this._firstUpdated = true
        this.firstUpdated()
      }
      this.updated()
    }
  }

  // --- Public API ---

  /** Override this to return your html`...` template */
  template() {
    return nothing
  }

  /** Trigger a re-render. Call this after changing internal state. */
  render() {
    if (this._connected) {
      this._applyRender()
    }
  }

  /** querySelector shortcut */
  $(selector) {
    return this.querySelector(selector)
  }

  /** querySelectorAll shortcut */
  $$(selector) {
    return this.querySelectorAll(selector)
  }

  // --- Lifecycle ---
  // Override connected() and disconnected() instead of
  // connectedCallback/disconnectedCallback — no need to call super.

  connectedCallback() {
    this._connected = true
    this._unbindEvents()
    this._bindEvents()
    this._bindSubscriptions()
    this._scheduleRender()
    this.connected()

    // Fire propsChanged for any props set before connection (lit-html sets
    // props before inserting into DOM, so the setter's _connected check
    // skips propsChanged during initial prop setting).
    // Only fire on first connection — not on reconnection (element moved in DOM).
    if (this.propsChanged && !this._hasConnected) {
      this._hasConnected = true
      const props = this.constructor.props
      if (props) {
        const initial = {}
        let hasInitial = false
        const names = Array.isArray(props) ? props : Object.keys(props)
        for (const name of names) {
          if (this._props[name] !== undefined) {
            initial[name] = { old: undefined, new: this._props[name] }
            hasInitial = true
          }
        }
        if (hasInitial) {
          queueMicrotask(() => this.propsChanged(initial))
        }
      }
    } else {
      this._hasConnected = true
    }
  }

  disconnectedCallback() {
    this._connected = false
    this._unbindEvents()
    this._unbindSubscriptions()
    this.disconnected()
  }

  /** Called when the element is added to the DOM. Override freely — no super needed. */
  connected() {}

  /** Called when the element is removed from the DOM. Override freely — no super needed. */
  disconnected() {}

  /** Called once after the first render. DOM is populated. Override for one-time
   *  setup that needs DOM access (binding scroll listeners, initializing widgets, focusing). */
  firstUpdated() {}

  /** Called after every render (DOM is up to date). Override for post-render work like
   *  measuring elements, initializing third-party widgets, or scrolling. */
  updated() {}

  // --- Subscriptions ---
  //
  // Auto-subscribe to anything with a .subscribe(fn) → unsubscribe contract.
  // Renders are batched via _scheduleRender() so multiple stores updating on
  // the same tick only trigger one render.
  //
  // Usage:
  //   import { appStore, playerStore } from './stores.js'
  //
  //   class MyComponent extends CoupElement {
  //     static subscribe = [appStore, playerStore]
  //
  //     template() {
  //       const { user } = appStore.state
  //       const { playing } = playerStore.state
  //       return html`<span>${user} ${playing ? '▶' : '⏸'}</span>`
  //     }
  //   }
  //
  // Works with coup Store, or anything that has subscribe(fn) → unsubscribe.

  _bindSubscriptions() {
    const sources = this.constructor.subscribe
    if (!sources) return
    this._subs = sources.map(s => s.subscribe((newState) => {
      if (this.storeChanged) {
        // Component owns the render — call this.render() when ready.
        // Async storeChanged just works: do your awaits, render when done.
        this.storeChanged(s, newState)
      } else {
        // No storeChanged defined — auto-render.
        this._scheduleRender()
      }
    }))
  }

  _unbindSubscriptions() {
    if (this._subs) {
      this._subs.forEach(fn => fn())
      this._subs = null
    }
  }

  // --- Global events ---

  _bindEvents() {
    const events = this.constructor.events
    if (!events) return

    this._eventHandlers = this._eventHandlers || {}
    for (const [eventName, methodName] of Object.entries(events)) {
      if (typeof this[methodName] !== 'function') {
        throw new Error(
          `${this.constructor.name}: static events references '${methodName}' but no such method exists`
        )
      }
      if (this._eventHandlers[eventName]) continue
      const handler = this[methodName].bind(this)
      this._eventHandlers[eventName] = handler
      window.addEventListener(eventName, handler)
    }
  }

  _unbindEvents() {
    if (!this._eventHandlers) return
    for (const [eventName, handler] of Object.entries(this._eventHandlers)) {
      window.removeEventListener(eventName, handler)
    }
    this._eventHandlers = {}
  }

  // --- Emit ---

  emit(name, detail = null) {
    window.dispatchEvent(
      new CustomEvent(name, { detail })
    )
  }
}
