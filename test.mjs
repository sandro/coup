import { chromium } from 'playwright'
import { createServer } from 'http'
import { readFileSync, existsSync } from 'fs'
import { join, extname } from 'path'

const ROOT = new URL('.', import.meta.url).pathname
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' }

const server = createServer((req, res) => {
  const path = join(ROOT, req.url === '/' ? '/example/index.html' : req.url)
  if (!existsSync(path)) { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'text/plain' })
  res.end(readFileSync(path))
})

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const PORT = server.address().port
const BASE = `http://127.0.0.1:${PORT}`

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()

const errors = []
page.on('pageerror', err => errors.push(err.message))

let failed = false
function assert(condition, msg) {
  if (!condition) { console.log('❌', msg); failed = true }
  else console.log('✅', msg)
}

await page.goto(`${BASE}/examples/2-tasks/index.html`)
await page.waitForTimeout(3000) // wait for CDN imports

if (errors.length > 0) {
  console.log('❌ Page errors:', errors)
  await browser.close(); server.close(); process.exit(1)
}

// Test 1: Initial render
const t1 = await page.locator('task-item').count()
assert(t1 === 3, `Initial render: ${t1} tasks (expected 3)`)

// Test 2: Task names
const names = await page.locator('.task-name').allInnerTexts()
assert(names[0] === 'Read coup source code', 'First task name correct')

// Test 3: Add a task
await page.locator('input[type="text"]').fill('New task')
await page.locator('button[type="submit"]').click()
await page.waitForTimeout(500)
const t3 = await page.locator('task-item').count()
assert(t3 === 4, `After add: ${t3} tasks (expected 4)`)

// Test 4: Keyed reorder — reverse
const idsBefore = await page.locator('.task-id').allInnerTexts()
await page.locator('button', { hasText: 'Reverse' }).click()
await page.waitForTimeout(500)
const idsAfter = await page.locator('.task-id').allInnerTexts()
assert(idsAfter[0] === idsBefore[idsBefore.length - 1], 'Reverse: first item was last')
assert(idsAfter[idsAfter.length - 1] === idsBefore[0], 'Reverse: last item was first')

// Test 5: Names follow their keys (proves keyed rendering)
const namesAfterReverse = await page.locator('.task-name').allInnerTexts()
assert(namesAfterReverse[0] === 'New task', 'Keyed: name follows ID after reverse')

// Double reverse restores original
await page.locator('button', { hasText: 'Reverse' }).click()
await page.waitForTimeout(500)
const namesRestored = await page.locator('.task-name').allInnerTexts()
assert(namesRestored[0] === 'Read coup source code', 'Double-reverse restores order')

// Test 6: Remove a task
await page.locator('task-item').first().locator('button[title="Remove"]').click()
await page.waitForTimeout(500)
const domAfterRemove = await page.locator('task-item').count()
assert(domAfterRemove === 3, `After remove: ${domAfterRemove} DOM items (expected 3)`)

// Verify correct item was removed
const namesAfterRemove = await page.locator('.task-name').allInnerTexts()
assert(namesAfterRemove[0] === 'Build a component', 'Correct item removed (first was "Read...")')

// Test 7: Move up
const preMove = await page.locator('.task-id').allInnerTexts()
await page.locator('task-item').nth(1).locator('button[title="Move up"]').click()
await page.waitForTimeout(500)
const postMove = await page.locator('.task-id').allInnerTexts()
assert(postMove[0] === preMove[1], 'Move up swapped items')

// Test 8: Shuffle stress
for (let i = 0; i < 5; i++) {
  await page.locator('button', { hasText: 'Shuffle' }).click()
  await page.waitForTimeout(200)
}
const afterShuffle = await page.locator('task-item').count()
assert(afterShuffle === 3, `After shuffles: ${afterShuffle} tasks (expected 3)`)

// Test 9: Static attrs (attributeChangedCallback)
const attrsResult = await page.evaluate(async () => {
  // Dynamically import and test inline
  const { CoupElement, html } = await import('coup')

  class AttrTest extends CoupElement {
    static tag = 'attr-test'
    static attrs = { label: String, count: Number, active: Boolean }
    template() {
      return html`<span>${this._attrs?.label ?? ''} ${this._attrs?.count ?? 0} ${this._attrs?.active ?? false}</span>`
    }
  }
  AttrTest.define()

  const el = document.createElement('attr-test')
  document.body.appendChild(el)

  // Wait for microtask render
  await new Promise(r => setTimeout(r, 50))

  // Set attrs
  el.setAttribute('label', 'hello')
  el.setAttribute('count', '42')
  el.setAttribute('active', '')
  await new Promise(r => setTimeout(r, 50))

  const text = el.textContent.trim()

  // Remove boolean attr
  el.removeAttribute('active')
  await new Promise(r => setTimeout(r, 50))
  const text2 = el.textContent.trim()

  el.remove()
  return { text, text2 }
})
assert(attrsResult.text === 'hello 42 true', `Static attrs: "${attrsResult.text}" (expected "hello 42 true")`)
assert(attrsResult.text2 === 'hello 42 false', `Boolean attr removed: "${attrsResult.text2}" (expected "hello 42 false")`)

// Test 10: Complete All
await page.locator('button', { hasText: 'Complete All' }).click()
await page.waitForTimeout(500)
const checkedCount = await page.locator('.task-item.done').count()
assert(checkedCount === 3, `Complete All: ${checkedCount} done (expected 3)`)

// Test 11: Static attrs with props (attr sets prop value)
const attrPropsResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  class AttrPropTest extends CoupElement {
    static tag = 'attr-prop-test'
    static attrs = { pid: String }
    static props = { pid: String }
    template() {
      return html`<span class="pid-val">${this.pid ?? 'none'}</span>`
    }
  }
  AttrPropTest.define()

  const el = document.createElement('attr-prop-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  el.setAttribute('pid', 'abc-123')
  await new Promise(r => setTimeout(r, 50))
  const t1 = el.querySelector('.pid-val')?.textContent

  // Change attr
  el.setAttribute('pid', 'xyz-789')
  await new Promise(r => setTimeout(r, 50))
  const t2 = el.querySelector('.pid-val')?.textContent

  el.remove()
  return { t1, t2 }
})
assert(attrPropsResult.t1 === 'abc-123', `Attr→prop initial: "${attrPropsResult.t1}" (expected "abc-123")`)
assert(attrPropsResult.t2 === 'xyz-789', `Attr→prop change: "${attrPropsResult.t2}" (expected "xyz-789")`)

// Test 12: Debug mode — warns on undefined template return
const debugTplResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  CoupElement.debug = true
  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))

  class BadTpl extends CoupElement {
    static tag = 'bad-tpl'
    template() { /* forgot return */ }
  }
  BadTpl.define()

  const el = document.createElement('bad-tpl')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const undefinedWarning = warnings.some(w => w.includes('returned undefined'))

  console.warn = origWarn
  CoupElement.debug = false
  el.remove()
  return { undefinedWarning }
})
assert(debugTplResult.undefinedWarning === true, 'Debug: warns on undefined template return')

// Test 13: Same object reference prop set — silently skips (no render, no warning)
// When a parent re-renders, lit-html re-assigns the same object to child props.
// This is normal and should not warn — it's indistinguishable from mutation.
const debugPropResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  CoupElement.debug = true
  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))

  class PropRef extends CoupElement {
    static tag = 'prop-ref'
    static props = { data: Object }
    _renderCount = 0
    template() { this._renderCount++; return html`<span>${JSON.stringify(this.data)}</span>` }
  }
  PropRef.define()

  const el = document.createElement('prop-ref')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const obj = { a: 1 }
  el.data = obj
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterSet = el._renderCount

  // Set same reference — should silently skip, no warning
  warnings.length = 0
  el.data = obj
  await new Promise(r => setTimeout(r, 50))

  const noWarning = !warnings.some(w => w.includes('same object reference'))
  const noExtraRender = el._renderCount === rendersAfterSet

  console.warn = origWarn
  CoupElement.debug = false
  el.remove()
  return { noWarning, noExtraRender }
})
assert(debugPropResult.noWarning === true, 'Debug: no warning on same object reference prop set')
assert(debugPropResult.noExtraRender === true, 'Debug: no extra render on same object reference prop set')

// Test 14: propsChanged fires once with all changes batched
const propsChangedResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  const calls = []

  class PropsBatch extends CoupElement {
    static tag = 'props-batch'
    static props = { a: String, b: String, c: Number }
    propsChanged(changes) {
      calls.push(structuredClone(changes))
    }
    template() { return html`<span>${this.a} ${this.b} ${this.c}</span>` }
  }
  PropsBatch.define()

  const el = document.createElement('props-batch')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // Set all three props synchronously (like lit-html does in a render pass)
  el.a = 'hello'
  el.b = 'world'
  el.c = 42

  // Wait for microtask batch
  await new Promise(r => setTimeout(r, 50))

  el.remove()
  return { callCount: calls.length, changes: calls[0] }
})
assert(propsChangedResult.callCount === 1, `propsChanged called ${propsChangedResult.callCount} times (expected 1)`)
assert(propsChangedResult.changes.a?.new === 'hello', 'propsChanged has a')
assert(propsChangedResult.changes.b?.new === 'world', 'propsChanged has b')
assert(propsChangedResult.changes.c?.new === 42, 'propsChanged has c')

// Test 15: propsChanged fires for initial props set before connection
const initialPropsResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')
  
  let received = null

  class InitProps extends CoupElement {
    static tag = 'init-props'
    static props = { name: String, count: Number }
    propsChanged(changes) { received = structuredClone(changes) }
    template() { return html`<span>${this.name} ${this.count}</span>` }
  }
  InitProps.define()

  const el = document.createElement('init-props')
  // Set props BEFORE adding to DOM (this is what lit-html does)
  el.name = 'hello'
  el.count = 42
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { received }
})
assert(initialPropsResult.received !== null, 'propsChanged fired for initial props')
assert(initialPropsResult.received.name?.new === 'hello', 'initial props has name')
assert(initialPropsResult.received.count?.new === 42, 'initial props has count')

// Test 16: updated() fires after every render
const updatedResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let updateCount = 0
  let domContent = null

  class UpdatedTest extends CoupElement {
    static tag = 'updated-test'
    state = { val: 'first' }
    updated() {
      updateCount++
      // DOM should reflect the latest render
      domContent = this.querySelector('span')?.textContent
    }
    template() { return html`<span>${this.state.val}</span>` }
  }
  UpdatedTest.define()

  const el = document.createElement('updated-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  const countAfterMount = updateCount

  el.state.val = 'second'
  el.render()
  await new Promise(r => setTimeout(r, 50))

  el.remove()
  return { countAfterMount, totalCount: updateCount, domContent }
})
assert(updatedResult.countAfterMount >= 1, `updated() fired on mount: ${updatedResult.countAfterMount}`)
assert(updatedResult.totalCount >= 2, `updated() fired again after render: ${updatedResult.totalCount}`)
assert(updatedResult.domContent === 'second', `DOM was current in updated(): "${updatedResult.domContent}"`)

// Test 17: storeChanged() callback on store subscription
const storeChangedResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const testStore = new Store({ project: 'alpha' })
  const calls = []

  class StoreCallback extends CoupElement {
    static tag = 'store-callback'
    static subscribe = [testStore]
    storeChanged(store, newState) {
      calls.push({ store: store === testStore, project: newState.project })
      // Component decides when to render
      this.render()
    }
    template() { return html`<span>${testStore.state.project}</span>` }
  }
  StoreCallback.define()

  const el = document.createElement('store-callback')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  testStore.set({ project: 'beta' })
  await new Promise(r => setTimeout(r, 50))

  testStore.set({ project: 'gamma' })
  await new Promise(r => setTimeout(r, 50))

  el.remove()
  return { callCount: calls.length, lastProject: calls[calls.length - 1]?.project, storeMatch: calls[0]?.store }
})
assert(storeChangedResult.callCount === 2, `storeChanged called ${storeChangedResult.callCount} times (expected 2)`)
assert(storeChangedResult.lastProject === 'gamma', `Last project: ${storeChangedResult.lastProject}`)
assert(storeChangedResult.storeMatch === true, 'storeChanged receives the correct store reference')

// =========================================================================
// Hector edge-case tests — issues discovered when building a real app
// =========================================================================

// Test 18: Array-style static props create working getters/setters
const arrayPropsResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  class ArrayProps extends CoupElement {
    static tag = 'array-props'
    static props = ['title', 'count']
    template() { return html`<span>${this.title}-${this.count}</span>` }
  }
  ArrayProps.define()

  const el = document.createElement('array-props')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  el.title = 'hello'
  el.count = 42
  await new Promise(r => setTimeout(r, 50))

  const text = el.querySelector('span')?.textContent
  el.remove()
  return { text }
})
assert(arrayPropsResult.text === 'hello-42', `Array-style props render: "${arrayPropsResult.text}" (expected "hello-42")`)

// Test 19: Array-style props fire propsChanged with initial values
const arrayPropsInitialResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let received = null

  class ArrayPropsInit extends CoupElement {
    static tag = 'array-props-init'
    static props = ['name', 'value']
    propsChanged(changes) { received = structuredClone(changes) }
    template() { return html`<span>${this.name}=${this.value}</span>` }
  }
  ArrayPropsInit.define()

  const el = document.createElement('array-props-init')
  el.name = 'color'
  el.value = 'red'
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { received }
})
assert(arrayPropsInitialResult.received !== null, 'Array props: propsChanged fired for initial props')
assert(arrayPropsInitialResult.received.name?.new === 'color', 'Array props: initial name correct')
assert(arrayPropsInitialResult.received.value?.new === 'red', 'Array props: initial value correct')

// Test 20: propsChanged does NOT re-fire on reconnection (keyed list reorder)
const reconnectResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  const calls = []

  class ReconnectTest extends CoupElement {
    static tag = 'reconnect-test'
    static props = { data: String }
    propsChanged(changes) { calls.push(structuredClone(changes)) }
    template() { return html`<span>${this.data}</span>` }
  }
  ReconnectTest.define()

  const el = document.createElement('reconnect-test')
  el.data = 'hello'
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  const callsAfterMount = calls.length

  // Disconnect and reconnect (simulates keyed list reorder)
  el.remove()
  await new Promise(r => setTimeout(r, 50))
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { callsAfterMount, totalCalls: calls.length }
})
assert(reconnectResult.callsAfterMount === 1, `propsChanged fired once on mount: ${reconnectResult.callsAfterMount}`)
assert(reconnectResult.totalCalls === 1, `propsChanged NOT re-fired on reconnect: ${reconnectResult.totalCalls} (expected 1)`)

// Test 21: updated() does NOT fire when template() throws
const updatedErrorResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let updatedFired = false
  const origError = console.error
  console.error = () => {} // suppress expected error

  class BadTemplate extends CoupElement {
    static tag = 'bad-template'
    template() { throw new Error('intentional') }
    updated() { updatedFired = true }
  }
  BadTemplate.define()

  const el = document.createElement('bad-template')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  console.error = origError
  el.remove()
  return { updatedFired }
})
assert(updatedErrorResult.updatedFired === false, 'updated() does NOT fire after template() error')

// Test 22: storeChanged + _scheduleRender doesn't double-render
const doubleRenderResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const store = new Store({ v: 0 })
  let renderCount = 0

  class DoubleRender extends CoupElement {
    static tag = 'double-render'
    static subscribe = [store]
    storeChanged(s, state) {
      // Component calls this.render() in storeChanged — old bug caused
      // _scheduleRender to fire a second render
      this.render()
    }
    template() {
      renderCount++
      return html`<span>${store.state.v}</span>`
    }
  }
  DoubleRender.define()

  const el = document.createElement('double-render')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  const rendersBefore = renderCount
  store.set({ v: 1 })
  await new Promise(r => setTimeout(r, 100))

  const rendersAfterUpdate = renderCount - rendersBefore
  el.remove()
  return { rendersAfterUpdate }
})
assert(doubleRenderResult.rendersAfterUpdate === 1, `Store update + storeChanged render: ${doubleRenderResult.rendersAfterUpdate} renders (expected 1)`)

// Test 23: Store subscription auto-renders without storeChanged
const autoRenderResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const store = new Store({ label: 'init' })

  class AutoRender extends CoupElement {
    static tag = 'auto-render'
    static subscribe = [store]
    // No storeChanged — should still auto-render
    template() { return html`<span class="ar">${store.state.label}</span>` }
  }
  AutoRender.define()

  const el = document.createElement('auto-render')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  const t1 = el.querySelector('.ar')?.textContent

  store.set({ label: 'updated' })
  await new Promise(r => setTimeout(r, 100))

  const t2 = el.querySelector('.ar')?.textContent
  el.remove()
  return { t1, t2 }
})
assert(autoRenderResult.t1 === 'init', `Auto-render initial: "${autoRenderResult.t1}"`)
assert(autoRenderResult.t2 === 'updated', `Auto-render after store change: "${autoRenderResult.t2}"`)

// Test 24: Disconnection cleans up store subscriptions
const disconnectSubResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const store = new Store({ x: 0 })
  let storeChangedAfterDisconnect = false

  class DisconnectSub extends CoupElement {
    static tag = 'disconnect-sub'
    static subscribe = [store]
    storeChanged(s, state) {
      storeChangedAfterDisconnect = true
    }
    template() { return html`<span>${store.state.x}</span>` }
  }
  DisconnectSub.define()

  const el = document.createElement('disconnect-sub')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // Disconnect
  el.remove()
  await new Promise(r => setTimeout(r, 50))

  // Reset flag
  storeChangedAfterDisconnect = false

  // Update store after disconnect — should NOT trigger storeChanged
  store.set({ x: 99 })
  await new Promise(r => setTimeout(r, 100))

  return { storeChangedAfterDisconnect }
})
assert(disconnectSubResult.storeChangedAfterDisconnect === false, 'Store subscription cleaned up on disconnect')

// Test 25: Multiple stores — storeChanged identifies which store changed
const multiStoreResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const storeA = new Store({ a: 1 })
  const storeB = new Store({ b: 2 })
  const calls = []

  class MultiStore extends CoupElement {
    static tag = 'multi-store'
    static subscribe = [storeA, storeB]
    storeChanged(store, state) {
      if (store === storeA) calls.push({ which: 'A', state: structuredClone(state) })
      if (store === storeB) calls.push({ which: 'B', state: structuredClone(state) })
    }
    template() { return html`<span>${storeA.state.a}-${storeB.state.b}</span>` }
  }
  MultiStore.define()

  const el = document.createElement('multi-store')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  storeA.set({ a: 10 })
  await new Promise(r => setTimeout(r, 50))

  storeB.set({ b: 20 })
  await new Promise(r => setTimeout(r, 50))

  el.remove()
  return { calls }
})
assert(multiStoreResult.calls.length === 2, `Multi-store: ${multiStoreResult.calls.length} calls (expected 2)`)
assert(multiStoreResult.calls[0].which === 'A' && multiStoreResult.calls[0].state.a === 10, 'Multi-store: storeA identified')
assert(multiStoreResult.calls[1].which === 'B' && multiStoreResult.calls[1].state.b === 20, 'Multi-store: storeB identified')

// Test 26: Prop change detection — same value doesn't trigger render
const sameValueResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let renderCount = 0

  class SameValue extends CoupElement {
    static tag = 'same-value'
    static props = { name: String }
    template() {
      renderCount++
      return html`<span>${this.name}</span>`
    }
  }
  SameValue.define()

  const el = document.createElement('same-value')
  document.body.appendChild(el)
  el.name = 'hello'
  await new Promise(r => setTimeout(r, 100))

  const countBefore = renderCount

  // Set same value — should NOT trigger render
  el.name = 'hello'
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { countBefore, countAfter: renderCount }
})
assert(sameValueResult.countBefore === sameValueResult.countAfter, `Same value skip: renders before=${sameValueResult.countBefore} after=${sameValueResult.countAfter}`)

// Test 27: Global events bind and unbind correctly
const eventsResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  const received = []

  class EventTest extends CoupElement {
    static tag = 'event-test'
    static events = { 'test-global-evt': 'onTestEvt' }
    onTestEvt(e) { received.push(e.detail) }
    template() { return html`<span>events</span>` }
  }
  EventTest.define()

  const el = document.createElement('event-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // Fire event while connected
  window.dispatchEvent(new CustomEvent('test-global-evt', { detail: 'a' }))
  await new Promise(r => setTimeout(r, 50))

  // Disconnect
  el.remove()
  await new Promise(r => setTimeout(r, 50))

  // Fire event after disconnect — should NOT be received
  window.dispatchEvent(new CustomEvent('test-global-evt', { detail: 'b' }))
  await new Promise(r => setTimeout(r, 50))

  return { received }
})
assert(eventsResult.received.length === 1, `Events: ${eventsResult.received.length} received (expected 1)`)
assert(eventsResult.received[0] === 'a', 'Events: received while connected')

// Test 28: emit() dispatches CustomEvent on window
const emitResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let receivedDetail = null

  class EmitTest extends CoupElement {
    static tag = 'emit-test'
    template() { return html`<span>emit</span>` }
  }
  EmitTest.define()

  const el = document.createElement('emit-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  window.addEventListener('my-custom-evt', e => { receivedDetail = e.detail }, { once: true })
  el.emit('my-custom-evt', { foo: 'bar' })
  await new Promise(r => setTimeout(r, 50))

  el.remove()
  return { receivedDetail }
})
assert(emitResult.receivedDetail?.foo === 'bar', `emit() dispatches event with detail: ${JSON.stringify(emitResult.receivedDetail)}`)

// Test 29: Store.set with function updater
const storeFnResult = await page.evaluate(async () => {
  const { Store } = await import('coup')

  const store = new Store({ count: 5 })
  store.set(s => ({ count: s.count + 10 }))
  const after = store.state.count

  // Ensure previous state is preserved
  store.set(s => ({ count: s.count * 2 }))
  const after2 = store.state.count

  return { after, after2 }
})
assert(storeFnResult.after === 15, `Store fn updater: ${storeFnResult.after} (expected 15)`)
assert(storeFnResult.after2 === 30, `Store fn chained: ${storeFnResult.after2} (expected 30)`)

// Test 30: Store.set preserves other keys (shallow merge)
const storeMergeResult = await page.evaluate(async () => {
  const { Store } = await import('coup')

  const store = new Store({ a: 1, b: 2, c: 3 })
  store.set({ b: 20 })
  return { state: structuredClone(store.state) }
})
assert(storeMergeResult.state.a === 1, 'Store merge: a preserved')
assert(storeMergeResult.state.b === 20, 'Store merge: b updated')
assert(storeMergeResult.state.c === 3, 'Store merge: c preserved')

// Test 31: Store unsubscribe works
const storeUnsubResult = await page.evaluate(async () => {
  const { Store } = await import('coup')

  const store = new Store({ x: 0 })
  let callCount = 0
  const unsub = store.subscribe(() => callCount++)

  store.set({ x: 1 })
  const countBefore = callCount

  unsub()
  store.set({ x: 2 })

  return { countBefore, countAfter: callCount }
})
assert(storeUnsubResult.countBefore === 1, 'Store unsub: called before unsub')
assert(storeUnsubResult.countAfter === 1, 'Store unsub: not called after unsub')

// Test 32: Async storeChanged — no render until component calls this.render()
const asyncStoreResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const store = new Store({ status: 'idle' })
  let renderCount = 0
  let renderSnapshots = []

  class AsyncStore extends CoupElement {
    static tag = 'async-store'
    static subscribe = [store]
    async storeChanged(s, state) {
      // Simulate async work (e.g. fetch from IndexedDB)
      await new Promise(r => setTimeout(r, 80))
      this.render()
    }
    template() {
      renderCount++
      renderSnapshots.push(store.state.status)
      return html`<span>${store.state.status}</span>`
    }
  }
  AsyncStore.define()

  const el = document.createElement('async-store')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const rendersAfterMount = renderCount

  store.set({ status: 'loading' })

  // Check immediately — should NOT have rendered yet (async work pending)
  await new Promise(r => setTimeout(r, 20))
  const rendersDuring = renderCount

  // Wait for async work to complete
  await new Promise(r => setTimeout(r, 150))
  const rendersAfter = renderCount
  const text = el.querySelector('span')?.textContent

  el.remove()
  return { rendersAfterMount, rendersDuring, rendersAfter, text, renderSnapshots }
})
assert(asyncStoreResult.rendersDuring === asyncStoreResult.rendersAfterMount,
  `Async storeChanged: no render during async work (${asyncStoreResult.rendersDuring} === ${asyncStoreResult.rendersAfterMount})`)
assert(asyncStoreResult.rendersAfter === asyncStoreResult.rendersAfterMount + 1,
  `Async storeChanged: exactly 1 render after async (${asyncStoreResult.rendersAfter})`)
assert(asyncStoreResult.text === 'loading', `Async storeChanged: DOM updated to "loading"`)

// Test 33: storeChanged without this.render() — no render happens
const noRenderResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const store = new Store({ v: 0 })
  let renderCount = 0
  const sideEffects = []

  class NoRenderStore extends CoupElement {
    static tag = 'no-render-store'
    static subscribe = [store]
    storeChanged(s, state) {
      // Just record the change, don't render
      sideEffects.push(state.v)
    }
    template() {
      renderCount++
      return html`<span>${store.state.v}</span>`
    }
  }
  NoRenderStore.define()

  const el = document.createElement('no-render-store')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const rendersAfterMount = renderCount

  store.set({ v: 1 })
  store.set({ v: 2 })
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { rendersAfterMount, rendersTotal: renderCount, sideEffects }
})
assert(noRenderResult.rendersTotal === noRenderResult.rendersAfterMount,
  `storeChanged without render(): no extra renders (${noRenderResult.rendersTotal} === ${noRenderResult.rendersAfterMount})`)
assert(noRenderResult.sideEffects.length === 2, `storeChanged without render(): side effects recorded (${noRenderResult.sideEffects})`)
assert(noRenderResult.sideEffects[0] === 1 && noRenderResult.sideEffects[1] === 2, 'storeChanged without render(): correct values')

// Test 34: Async storeChanged — multiple rapid store updates, only last render wins
const asyncBatchResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')

  const store = new Store({ page: 'a' })
  let renderCount = 0

  class AsyncBatch extends CoupElement {
    static tag = 'async-batch'
    static subscribe = [store]
    async storeChanged(s, state) {
      await new Promise(r => setTimeout(r, 50))
      this.render()
    }
    template() {
      renderCount++
      return html`<span class="ab">${store.state.page}</span>`
    }
  }
  AsyncBatch.define()

  const el = document.createElement('async-batch')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const rendersAfterMount = renderCount

  // Rapid-fire store updates
  store.set({ page: 'b' })
  store.set({ page: 'c' })
  store.set({ page: 'd' })

  // Wait for all async storeChanged to resolve
  await new Promise(r => setTimeout(r, 200))

  const text = el.querySelector('.ab')?.textContent

  el.remove()
  return { rendersAfterMount, rendersTotal: renderCount, text }
})
assert(asyncBatchResult.text === 'd', `Async batch: final DOM shows "d" (got "${asyncBatchResult.text}")`)
// Each store.set triggers a separate storeChanged, each awaits and renders — 3 renders
assert(asyncBatchResult.rendersTotal === asyncBatchResult.rendersAfterMount + 3,
  `Async batch: 3 renders for 3 updates (${asyncBatchResult.rendersTotal - asyncBatchResult.rendersAfterMount})`)

// =========================================================================
// firstUpdated() tests
// =========================================================================

// Test 35: firstUpdated fires once after first render
const firstUpdatedResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let firstUpdatedCount = 0
  let updatedCount = 0
  let domInFirstUpdated = null

  class FirstUpdatedTest extends CoupElement {
    static tag = 'first-updated-test'
    state = { val: 'initial' }
    firstUpdated() {
      firstUpdatedCount++
      domInFirstUpdated = this.querySelector('span')?.textContent
    }
    updated() { updatedCount++ }
    template() { return html`<span>${this.state.val}</span>` }
  }
  FirstUpdatedTest.define()

  const el = document.createElement('first-updated-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  const firstUpdatedAfterMount = firstUpdatedCount
  const updatedAfterMount = updatedCount

  // Trigger additional renders
  el.state.val = 'second'
  el.render()
  await new Promise(r => setTimeout(r, 50))

  el.state.val = 'third'
  el.render()
  await new Promise(r => setTimeout(r, 50))

  el.remove()
  return {
    firstUpdatedAfterMount,
    firstUpdatedTotal: firstUpdatedCount,
    updatedTotal: updatedCount,
    domInFirstUpdated
  }
})
assert(firstUpdatedResult.firstUpdatedAfterMount === 1, 'firstUpdated: fired on first render')
assert(firstUpdatedResult.firstUpdatedTotal === 1, `firstUpdated: fired exactly once (${firstUpdatedResult.firstUpdatedTotal})`)
assert(firstUpdatedResult.updatedTotal >= 3, `updated: fired on every render (${firstUpdatedResult.updatedTotal})`)
assert(firstUpdatedResult.domInFirstUpdated === 'initial', `firstUpdated: DOM was populated ("${firstUpdatedResult.domInFirstUpdated}")`)

// Test 36: firstUpdated does NOT re-fire on reconnection
const firstUpdatedReconnectResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let count = 0

  class FirstUpdatedReconnect extends CoupElement {
    static tag = 'first-updated-reconnect'
    firstUpdated() { count++ }
    template() { return html`<span>hi</span>` }
  }
  FirstUpdatedReconnect.define()

  const el = document.createElement('first-updated-reconnect')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  await new Promise(r => setTimeout(r, 50))
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { count }
})
assert(firstUpdatedReconnectResult.count === 1, `firstUpdated: not re-fired on reconnect (${firstUpdatedReconnectResult.count})`)

// Test 37: firstUpdated fires before updated on first render
const firstUpdatedOrderResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  const order = []

  class FirstUpdatedOrder extends CoupElement {
    static tag = 'first-updated-order'
    firstUpdated() { order.push('firstUpdated') }
    updated() { order.push('updated') }
    template() { return html`<span>order</span>` }
  }
  FirstUpdatedOrder.define()

  const el = document.createElement('first-updated-order')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 100))

  el.remove()
  return { order }
})
assert(firstUpdatedOrderResult.order[0] === 'firstUpdated', 'firstUpdated fires before updated')
assert(firstUpdatedOrderResult.order[1] === 'updated', 'updated fires after firstUpdated')

// =========================================================================
// Shallow equality tests (props)
// =========================================================================

// Test 38: Prop set with equivalent array skips render
const shallowArrayResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let renderCount = 0

  class ShallowArray extends CoupElement {
    static tag = 'shallow-array'
    static props = { items: Array }
    template() {
      renderCount++
      return html`<span>${(this.items || []).join(',')}</span>`
    }
  }
  ShallowArray.define()

  const el = document.createElement('shallow-array')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const a = { id: 1 }
  const b = { id: 2 }
  el.items = [a, b]
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterFirst = renderCount

  // Set a new array with the same items — should skip
  el.items = [a, b]
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterSame = renderCount

  // Set a different array — should render
  el.items = [a]
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterDiff = renderCount

  el.remove()
  return { rendersAfterFirst, rendersAfterSame, rendersAfterDiff }
})
assert(shallowArrayResult.rendersAfterSame === shallowArrayResult.rendersAfterFirst,
  `Shallow array: same items skips render (${shallowArrayResult.rendersAfterSame} === ${shallowArrayResult.rendersAfterFirst})`)
assert(shallowArrayResult.rendersAfterDiff === shallowArrayResult.rendersAfterFirst + 1,
  `Shallow array: different items triggers render`)

// Test 39: Prop set with equivalent plain object skips render
const shallowObjResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let renderCount = 0

  class ShallowObj extends CoupElement {
    static tag = 'shallow-obj'
    static props = { data: Object }
    template() {
      renderCount++
      return html`<span>${JSON.stringify(this.data)}</span>`
    }
  }
  ShallowObj.define()

  const el = document.createElement('shallow-obj')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  el.data = { name: 'Ada', age: 30 }
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterFirst = renderCount

  // Same shape, same values — should skip
  el.data = { name: 'Ada', age: 30 }
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterSame = renderCount

  // Different value — should render
  el.data = { name: 'Ada', age: 31 }
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterDiff = renderCount

  el.remove()
  return { rendersAfterFirst, rendersAfterSame, rendersAfterDiff }
})
assert(shallowObjResult.rendersAfterSame === shallowObjResult.rendersAfterFirst,
  `Shallow object: same values skips render (${shallowObjResult.rendersAfterSame} === ${shallowObjResult.rendersAfterFirst})`)
assert(shallowObjResult.rendersAfterDiff === shallowObjResult.rendersAfterFirst + 1,
  `Shallow object: different values triggers render`)

// Test 40: Class instances bypass shallow equality (use strict ===)
const shallowClassResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  let renderCount = 0

  class MyModel {
    constructor(n) { this.name = n }
  }

  class ShallowClass extends CoupElement {
    static tag = 'shallow-class'
    static props = { model: Object }
    template() {
      renderCount++
      return html`<span>${this.model?.name}</span>`
    }
  }
  ShallowClass.define()

  const el = document.createElement('shallow-class')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const m1 = new MyModel('Ada')
  el.model = m1
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterFirst = renderCount

  // New instance with same values — class instance, should NOT shallow compare
  const m2 = new MyModel('Ada')
  el.model = m2
  await new Promise(r => setTimeout(r, 50))
  const rendersAfterNew = renderCount

  el.remove()
  return { rendersAfterFirst, rendersAfterNew }
})
assert(shallowClassResult.rendersAfterNew === shallowClassResult.rendersAfterFirst + 1,
  `Shallow class: different instances trigger render (not shallow compared)`)

// =========================================================================
// Debug: Object.freeze + reserved name warnings
// =========================================================================

// Test 41: Debug mode freezes objects assigned to props
const freezePropResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')
  CoupElement.debug = true

  class FreezeProp extends CoupElement {
    static tag = 'freeze-prop'
    static props = { data: Object }
    template() { return html`<span>${JSON.stringify(this.data)}</span>` }
  }
  FreezeProp.define()

  const el = document.createElement('freeze-prop')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  el.data = { name: 'Ada' }
  await new Promise(r => setTimeout(r, 50))

  const frozen = Object.isFrozen(el.data)

  CoupElement.debug = false
  el.remove()
  return { frozen }
})
assert(freezePropResult.frozen === true, 'Debug: Object.freeze freezes props')

// Test 42: Reserved prop name warning in debug mode
const reservedResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')
  CoupElement.debug = true

  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))

  class ReservedProp extends CoupElement {
    static tag = 'reserved-prop'
    static props = { template: String }
  }
  ReservedProp.define()
  try { document.createElement('reserved-prop') } catch(e) {}

  console.warn = origWarn
  CoupElement.debug = false

  const propWarning = warnings.some(w => w.includes('prop "template" shadows'))
  return { propWarning }
})
assert(reservedResult.propWarning === true, 'Debug: warns on reserved prop name')

// Test 43: Debug mode does NOT freeze class instances assigned to props
const freezeClassResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')
  CoupElement.debug = true

  class MyEditor {
    constructor() { this.isInitialized = false }
  }

  class EditorHost extends CoupElement {
    static tag = 'editor-host'
    static props = { editor: Object }
    template() { return html`<span>ok</span>` }
  }
  EditorHost.define()

  const el = document.createElement('editor-host')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  const inst = new MyEditor()
  el.editor = inst
  await new Promise(r => setTimeout(r, 50))

  const frozen = Object.isFrozen(el.editor)
  let canMutate = false
  try {
    el.editor.isInitialized = true
    canMutate = el.editor.isInitialized === true
  } catch(e) {}

  CoupElement.debug = false
  el.remove()
  return { frozen, canMutate }
})
assert(freezeClassResult.frozen === false, 'Debug: class instances are NOT frozen')
assert(freezeClassResult.canMutate === true, 'Debug: class instances remain mutable')


// --- Render monitor (debug mode) -------------------------------------------
// coup re-renders whole components, so a continuously-changing value is cheap
// in a leaf and expensive in an ancestor. Debug mode measures that and warns.

// Test 44: render monitor tallies renders and attributes them to store keys
const monitorResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const store = new Store({ count: 0, unrelated: 0 })

  class MonTally extends CoupElement {
    static tag = 'mon-tally'
    static subscribe = [store]
    template() { return html`<span>${store.state.count}</span>` }
  }
  MonTally.define()

  const el = document.createElement('mon-tally')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  for (let i = 0; i < 3; i++) {
    store.set({ count: i + 1 })
    await new Promise(r => setTimeout(r, 20))
  }

  const rows = window.__coupRenders()
  const row = rows.find(r => r.tag === 'mon-tally')
  const writes = window.__coupStoreWrites()

  CoupElement.debug = false
  el.remove()
  return {
    renders: row ? row.renders : 0,
    drivenBy: row ? row['driven by'] : '',
    hasTiming: row ? typeof row['total ms'] === 'number' : false,
    writeCount: writes.length,
  }
})
assert(monitorResult.renders === 4, `Monitor: counted renders (got ${monitorResult.renders}, expected 4: mount + 3 writes)`)
assert(monitorResult.drivenBy.includes('count'), `Monitor: attributed renders to 'count' (got "${monitorResult.drivenBy}")`)
assert(monitorResult.hasTiming, 'Monitor: records render timing')
assert(monitorResult.writeCount === 3, `Monitor: logged store writes (got ${monitorResult.writeCount})`)

// Test 45: no-op writes are recorded separately from real changes
const noopResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const store = new Store({ n: 7 })
  class MonNoop extends CoupElement {
    static tag = 'mon-noop'
    static subscribe = [store]
    template() { return html`<span>${store.state.n}</span>` }
  }
  MonNoop.define()
  const el = document.createElement('mon-noop')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  store.set({ n: 7 })  // same value: still notifies, still re-renders
  await new Promise(r => setTimeout(r, 30))

  const w = window.__coupStoreWrites()[0]
  CoupElement.debug = false
  el.remove()
  return { changed: w.keys, noop: w.noop }
})
assert(noopResult.changed.length === 0, 'Monitor: unchanged value not counted as a change')
assert(noopResult.noop.includes('n'), 'Monitor: unchanged value logged as a no-op write')

// Test 46: a storm warns and names the store key responsible
const stormResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const warnings = []
  const origWarn = console.warn
  console.warn = (...a) => { warnings.push(String(a[0])); origWarn.apply(console, a) }

  const store = new Store({ ticker: 0 })
  class MonStorm extends CoupElement {
    static tag = 'mon-storm'
    static subscribe = [store]
    template() { return html`<span>${store.state.ticker}</span>` }
  }
  MonStorm.define()
  const el = document.createElement('mon-storm')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // 40 separate tasks so each write gets its own render (a tight synchronous
  // loop would batch into one microtask and legitimately render once).
  for (let i = 0; i < 40; i++) {
    store.set({ ticker: i + 1 })
    await new Promise(r => setTimeout(r, 5))
  }

  console.warn = origWarn
  CoupElement.debug = false
  el.remove()
  const storm = warnings.find(w => w.includes('render storm'))
  return { warned: !!storm, text: storm || '' }
})
assert(stormResult.warned, 'Monitor: warns on a render storm')
assert(stormResult.text.includes('mon-storm'), 'Monitor: storm warning names the component')
assert(stormResult.text.includes('ticker'), `Monitor: storm warning names the store key (got "${stormResult.text.slice(0, 160)}")`)

// Test 47: batched writes in one tick stay a single render (no false alarm)
const batchResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const store = new Store({ a: 0, b: 0 })
  class MonBatch extends CoupElement {
    static tag = 'mon-batch'
    static subscribe = [store]
    template() { return html`<span>${store.state.a}${store.state.b}</span>` }
  }
  MonBatch.define()
  const el = document.createElement('mon-batch')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))
  window.__coupResetRenders()

  for (let i = 0; i < 30; i++) store.set({ a: i, b: i })  // same tick
  await new Promise(r => setTimeout(r, 50))

  const rows = window.__coupRenders()
  const row = rows.find(r => r.tag === 'mon-batch')
  CoupElement.debug = false
  el.remove()
  return { renders: row ? row.renders : 0 }
})
assert(batchResult.renders === 1, `Monitor: 30 same-tick writes = 1 render (got ${batchResult.renders})`)

// Test 48: monitor is inert when debug is off
const offResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()
  CoupElement.debug = false

  const store = new Store({ v: 0 })
  class MonOff extends CoupElement {
    static tag = 'mon-off'
    static subscribe = [store]
    template() { return html`<span>${store.state.v}</span>` }
  }
  MonOff.define()
  const el = document.createElement('mon-off')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))
  for (let i = 0; i < 5; i++) { store.set({ v: i }); await new Promise(r => setTimeout(r, 10)) }

  const rows = window.__coupRenders()
  const writes = window.__coupStoreWrites()
  el.remove()
  return { rowCount: rows.length, writeCount: writes.length, stillRendered: el.textContent }
})
assert(offResult.rowCount === 0, 'Monitor: records nothing when debug is off')
assert(offResult.writeCount === 0, 'Monitor: logs no store writes when debug is off')

// Test 49: debug=true logs a cheap render line, no stack trace
const traceDefaultResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true  // not 'trace' — no stacks
  window.__coupResetRenders()

  let traces = 0
  let debugs = 0
  const origTrace = console.trace
  const origDebug = console.debug
  console.trace = () => { traces++ }
  console.debug = (...a) => { if (String(a[0]).includes('render')) debugs++ }

  const store = new Store({ n: 0 })
  class TraceDefault extends CoupElement {
    static tag = 'trace-default'
    static subscribe = [store]
    template() { return html`<span>${store.state.n}</span>` }
  }
  TraceDefault.define()
  const el = document.createElement('trace-default')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  for (let i = 0; i < 5; i++) {
    store.set({ n: i + 1 })
    await new Promise(r => setTimeout(r, 10))
  }

  console.trace = origTrace
  console.debug = origDebug
  CoupElement.debug = false
  el.remove()
  return { traces, debugs }
})
assert(traceDefaultResult.traces === 0, `Trace: debug=true prints no stack traces (got ${traceDefaultResult.traces})`)
assert(traceDefaultResult.debugs >= 6, `Trace: cheap per-render debug line still fires (got ${traceDefaultResult.debugs}, expected >=6: mount + 5 writes)`)

// Test 50: the cheap render line names the store key that caused it
const traceCauseResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const lines = []
  const origDebug = console.debug
  console.debug = (...a) => { lines.push(String(a[0])) }

  const store = new Store({ sidebarWidth: 100 })
  class TraceCause extends CoupElement {
    static tag = 'trace-cause'
    static subscribe = [store]
    template() { return html`<span>${store.state.sidebarWidth}</span>` }
  }
  TraceCause.define()
  const el = document.createElement('trace-cause')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  store.set({ sidebarWidth: 200 })
  await new Promise(r => setTimeout(r, 30))

  console.debug = origDebug
  CoupElement.debug = false
  el.remove()
  const caused = lines.find(l => l.includes('sidebarWidth'))
  return { caused: caused || '' }
})
assert(traceCauseResult.caused.includes('trace-cause'), `Trace: render line names the tag (got "${traceCauseResult.caused}")`)
assert(traceCauseResult.caused.includes('sidebarWidth'), `Trace: render line names the causing store key (got "${traceCauseResult.caused}")`)

// Test 51: debug='trace' coalesces a burst to a single stack trace
const traceBurstResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true  // mount without tracing, to keep it out of the count
  window.__coupResetRenders()

  const store = new Store({ ticker: 0 })
  class TraceBurst extends CoupElement {
    static tag = 'trace-burst'
    static subscribe = [store]
    template() { return html`<span>${store.state.ticker}</span>` }
  }
  TraceBurst.define()
  const el = document.createElement('trace-burst')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // Spy after mount so only the burst below is measured.
  let traces = 0
  const origTrace = console.trace
  const origGroup = console.groupCollapsed
  const origEnd = console.groupEnd
  console.trace = () => { traces++ }
  console.groupCollapsed = () => {}
  console.groupEnd = () => {}
  CoupElement.debug = 'trace'
  window.__coupResetRenders()  // empty s.times so the burst below starts fresh

  // 30 renders spaced 5ms apart — all inside one STORM_WINDOW_MS (1000ms).
  for (let i = 0; i < 30; i++) {
    store.set({ ticker: i + 1 })
    await new Promise(r => setTimeout(r, 5))
  }

  console.trace = origTrace
  console.groupCollapsed = origGroup
  console.groupEnd = origEnd
  CoupElement.debug = false
  el.remove()
  return { traces }
})
assert(traceBurstResult.traces === 1, `Trace: a 30-render burst coalesces to 1 trace (got ${traceBurstResult.traces})`)

// Test 52: after the tag goes quiet for a window, the next render traces again
const traceQuietResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true  // mount without tracing, to keep it out of the count
  window.__coupResetRenders()

  const store = new Store({ v: 0 })
  class TraceQuiet extends CoupElement {
    static tag = 'trace-quiet'
    static subscribe = [store]
    template() { return html`<span>${store.state.v}</span>` }
  }
  TraceQuiet.define()
  const el = document.createElement('trace-quiet')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // Spy after mount so only the writes below are measured.
  let traces = 0
  const origTrace = console.trace
  const origGroup = console.groupCollapsed
  const origEnd = console.groupEnd
  console.trace = () => { traces++ }
  console.groupCollapsed = () => {}
  console.groupEnd = () => {}
  CoupElement.debug = 'trace'
  window.__coupResetRenders()  // empty s.times so the first write starts fresh

  store.set({ v: 1 })                       // first render of a burst -> trace
  await new Promise(r => setTimeout(r, 20))
  const afterFirst = traces
  await new Promise(r => setTimeout(r, 1100)) // idle past STORM_WINDOW_MS
  store.set({ v: 2 })                       // quiet again -> trace once more
  await new Promise(r => setTimeout(r, 20))

  console.trace = origTrace
  console.groupCollapsed = origGroup
  console.groupEnd = origEnd
  CoupElement.debug = false
  el.remove()
  return { afterFirst, afterQuiet: traces }
})
assert(traceQuietResult.afterFirst === 1, `Trace: first render of a burst traces (got ${traceQuietResult.afterFirst})`)
assert(traceQuietResult.afterQuiet === 2, `Trace: a render after a quiet window traces again (got ${traceQuietResult.afterQuiet})`)

// Test 53: debug='trace' is a superset of true — it still counts renders
const traceSupersetResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = 'trace'
  window.__coupResetRenders()
  const origTrace = console.trace, origGroup = console.groupCollapsed, origEnd = console.groupEnd
  console.trace = () => {}; console.groupCollapsed = () => {}; console.groupEnd = () => {}

  const store = new Store({ count: 0 })
  class TraceSuperset extends CoupElement {
    static tag = 'trace-superset'
    static subscribe = [store]
    template() { return html`<span>${store.state.count}</span>` }
  }
  TraceSuperset.define()
  const el = document.createElement('trace-superset')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))
  for (let i = 0; i < 3; i++) { store.set({ count: i + 1 }); await new Promise(r => setTimeout(r, 20)) }

  const rows = window.__coupRenders()
  const row = rows.find(r => r.tag === 'trace-superset')
  console.trace = origTrace; console.groupCollapsed = origGroup; console.groupEnd = origEnd
  CoupElement.debug = false
  el.remove()
  return { renders: row ? row.renders : 0 }
})
assert(traceSupersetResult.renders === 4, `Trace: debug='trace' still counts renders (got ${traceSupersetResult.renders}, expected 4)`)

// Test 54: debug=false means no render logging at all
const traceOffResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = false

  let traces = 0
  let debugs = 0
  const origTrace = console.trace
  const origDebug = console.debug
  console.trace = () => { traces++ }
  console.debug = (...a) => { if (String(a[0]).includes('render')) debugs++ }

  const store = new Store({ n: 0 })
  class TraceOff extends CoupElement {
    static tag = 'trace-off'
    static subscribe = [store]
    template() { return html`<span>${store.state.n}</span>` }
  }
  TraceOff.define()
  const el = document.createElement('trace-off')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))
  for (let i = 0; i < 3; i++) { store.set({ n: i + 1 }); await new Promise(r => setTimeout(r, 10)) }

  console.trace = origTrace
  console.debug = origDebug
  el.remove()
  return { traces, debugs }
})
assert(traceOffResult.traces === 0, 'Trace: no traces when debug is off')
assert(traceOffResult.debugs === 0, 'Trace: no render logging at all when debug is off')

// Test 55: a storm on a FRESH page still warns.
// Regression: the cooldown used `|| 0` as its "never warned" sentinel, but
// performance.now() starts near 0, so `t - 0` read as the page's age and
// suppressed every storm during the first STORM_COOLDOWN_MS — exactly when
// startup storms happen. A fresh page is used because the main suite runs long
// enough that performance.now() has already passed the cooldown, which is what
// let the original bug hide.
const freshPage = await browser.newPage()
await freshPage.goto(`${BASE}/examples/2-tasks/index.html`)
await freshPage.waitForTimeout(1500)
const earlyStormResult = await freshPage.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const warnings = []
  const origWarn = console.warn
  console.warn = (...a) => { warnings.push(String(a[0])) }

  const store = new Store({ tick: 0 })
  class EarlyStorm extends CoupElement {
    static tag = 'early-storm'
    static subscribe = [store]
    template() { return html`<span>${store.state.tick}</span>` }
  }
  EarlyStorm.define()
  const el = document.createElement('early-storm')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  for (let i = 0; i < 30; i++) {
    store.set({ tick: i + 1 })
    await new Promise(r => setTimeout(r, 5))
  }

  console.warn = origWarn
  CoupElement.debug = false
  el.remove()
  return {
    pageAge: Math.round(performance.now()),
    warned: warnings.filter(w => w.includes('render storm')).length,
  }
})
await freshPage.close()
assert(earlyStormResult.pageAge < 5000, `Storm: test really did run early in page life (age ${earlyStormResult.pageAge}ms)`)
assert(earlyStormResult.warned === 1, `Storm: a storm on a fresh page warns (got ${earlyStormResult.warned})`)

// Test 56: the warning blames the key driving the CURRENT window.
// Regression: render counts were windowed but the key tally was cumulative, so
// a key that had driven many renders earlier in the component's life outvoted
// the key actually causing the storm.
const stormKeyWindowResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const warnings = []
  const origWarn = console.warn
  console.warn = (...a) => { warnings.push(String(a[0])) }

  const store = new Store({ oldKey: 0, newKey: 0 })
  class StormKeys extends CoupElement {
    static tag = 'storm-keys'
    static subscribe = [store]
    template() { return html`<span>${store.state.oldKey}${store.state.newKey}</span>` }
  }
  StormKeys.define()
  const el = document.createElement('storm-keys')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // Phase 1: 40 renders at ~10/sec — busy, but under STORM_RENDERS.
  for (let i = 0; i < 40; i++) {
    store.set({ oldKey: i + 1 })
    await new Promise(r => setTimeout(r, 100))
  }
  const warnedAfterPhase1 = warnings.filter(w => w.includes('render storm')).length

  // Phase 2: a real storm, driven only by newKey.
  for (let i = 0; i < 30; i++) {
    store.set({ newKey: i + 1 })
    await new Promise(r => setTimeout(r, 5))
  }

  console.warn = origWarn
  CoupElement.debug = false
  el.remove()
  const storm = warnings.find(w => w.includes('render storm')) || ''
  const newPos = storm.indexOf('newKey')
  const oldPos = storm.indexOf('oldKey')
  return {
    warnedAfterPhase1,
    storm: storm.slice(0, 200),
    namesNewKey: newPos !== -1,
    // newKey drove this window, so it must be listed first (keys are sorted by count)
    newKeyRanksFirst: newPos !== -1 && (oldPos === -1 || newPos < oldPos),
  }
})
assert(stormKeyWindowResult.warnedAfterPhase1 === 0, `Storm: 10 renders/sec is not a storm (got ${stormKeyWindowResult.warnedAfterPhase1} warnings)`)
assert(stormKeyWindowResult.namesNewKey, `Storm: names the key driving the current window (got "${stormKeyWindowResult.storm}")`)
assert(stormKeyWindowResult.newKeyRanksFirst, `Storm: the window's dominant key ranks first (got "${stormKeyWindowResult.storm}")`)

// Test 57: the reported worst render is from the window, not all time
const stormMaxWindowResult = await page.evaluate(async () => {
  const { CoupElement, Store, html } = await import('coup')
  CoupElement.debug = true
  window.__coupResetRenders()

  const warnings = []
  const origWarn = console.warn
  console.warn = (...a) => { warnings.push(String(a[0])) }

  const store = new Store({ v: 0, heavy: false })
  class StormMax extends CoupElement {
    static tag = 'storm-max'
    static subscribe = [store]
    template() {
      if (store.state.heavy) { const t = performance.now(); while (performance.now() - t < 40) {} }
      return html`<span>${store.state.v}</span>`
    }
  }
  StormMax.define()
  const el = document.createElement('storm-max')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  store.set({ heavy: true })                    // one deliberately 40ms render
  await new Promise(r => setTimeout(r, 80))
  store.set({ heavy: false })
  await new Promise(r => setTimeout(r, 1200))   // age it out of the window

  for (let i = 0; i < 30; i++) {                // storm of cheap renders
    store.set({ v: i + 1 })
    await new Promise(r => setTimeout(r, 5))
  }

  console.warn = origWarn
  const lifetimeMax = window.__coupRenders().find(r => r.tag === 'storm-max')['max ms']
  CoupElement.debug = false
  el.remove()
  const storm = warnings.find(w => w.includes('render storm')) || ''
  const m = storm.match(/\(([\d.]+)ms worst/)
  return { windowMax: m ? parseFloat(m[1]) : null, lifetimeMax }
})
assert(stormMaxWindowResult.windowMax !== null && stormMaxWindowResult.windowMax < 10, `Storm: worst render is measured over the window (got ${stormMaxWindowResult.windowMax}ms, expected the cheap renders not the old 40ms one)`)
assert(stormMaxWindowResult.lifetimeMax >= 35, `Storm: __coupRenders() still reports the lifetime max (got ${stormMaxWindowResult.lifetimeMax}ms)`)


// live() re-syncs an input the user has typed into.
// lit's default dirty-check compares against the last committed value, not the
// DOM. Re-rendering a value the user typed over is skipped, so a "format"/"reset"
// button that recomputes the original string silently does nothing.
const liveResult = await page.evaluate(async () => {
  const { CoupElement, html, live } = await import('coup')

  class LiveTest extends CoupElement {
    static tag = 'live-test'
    constructor() { super(); this.state = { plain: 'original', live: 'original' } }
    template() {
      return html`
        <input class="plain" .value=${this.state.plain}>
        <input class="live" .value=${live(this.state.live)}>
      `
    }
  }
  LiveTest.define()

  const el = document.createElement('live-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))

  // The user types over both, the way a real edit does.
  const plain = el.querySelector('.plain')
  const live_ = el.querySelector('.live')
  plain.value = 'typed'
  live_.value = 'typed'

  // The component puts the original value back and re-renders.
  el.state.plain = 'original'
  el.state.live = 'original'
  el.render()
  await new Promise(r => setTimeout(r, 50))

  const out = { plain: plain.value, live: live_.value }
  el.remove()
  return out
})
assert(liveResult.live === 'original', `live(): re-render overwrites what the user typed (got "${liveResult.live}")`)
assert(liveResult.plain === 'typed', `live(): plain .value binding still skips the write, which is why live() exists (got "${liveResult.plain}")`)

// Test: debug-mode select/.value warning ------------------------------------
// Capture console warnings from the Playwright side (the page cannot listen to
// its own console events).
const selectWarnings = []
page.on('console', (m) => {
  const t = m.text()
  if (t.includes('[coup]') && t.includes('.value') && t.includes('select')) selectWarnings.push(t)
})
const selectWarnResult = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')
  CoupElement.debug = true

  // Buggy: .value on a select whose options render dynamically
  class BuggySelect extends CoupElement {
    static tag = 'buggy-select'
    constructor() { super(); this.state = { current: 'mystic', voices: [{ id: 'sage', name: 'Sage' }, { id: 'mystic', name: 'Mystic' }] } }
    template() {
      return html`<select .value=${this.state.current}>${this.state.voices.map(v => html`<option value=${v.id}>${v.name}</option>`)}</select>`
    }
  }
  BuggySelect.define()
  const buggy = document.createElement('buggy-select')
  document.body.appendChild(buggy)
  await new Promise(r => setTimeout(r, 50))

  // Re-render to confirm the warning fires once (deduped), not per render
  buggy.render()
  await new Promise(r => setTimeout(r, 50))

  // Control: ?selected on options must NOT warn
  class FixedSelect extends CoupElement {
    static tag = 'fixed-select'
    constructor() { super(); this.state = { current: 'mystic', voices: [{ id: 'sage', name: 'Sage' }, { id: 'mystic', name: 'Mystic' }] } }
    template() {
      return html`<select>${this.state.voices.map(v => html`<option value=${v.id} ?selected=${v.id === this.state.current}>${v.name}</option>`)}</select>`
    }
  }
  FixedSelect.define()
  const fixed = document.createElement('fixed-select')
  document.body.appendChild(fixed)
  await new Promise(r => setTimeout(r, 50))

  const select = (el) => el.querySelector('select')
  const out = { buggyValue: select(buggy).value, fixedValue: select(fixed).value }
  buggy.remove(); fixed.remove()
  CoupElement.debug = false
  return out
})
// One deduped warning for the buggy component, none for the ?selected control.
assert(selectWarnings.length === 1,
  `debug: .value-on-dynamic-select warns exactly once (got ${selectWarnings.length})`)
assert(selectWarnResult.buggyValue === 'sage', 'debug: buggy select auto-selects first option')
assert(selectWarnResult.fixedValue === 'mystic', 'debug: ?selected fix keeps the right option')


// --- Render error boundary -------------------------------------------------
//
// A template() that throws used to leave lit-html's half-applied DOM in place.
// That stale tree is worse than a blank one: it is the last good frame, with
// live controls describing a state the app has left. The bug that prompted this
// left a Stop button and a running clock on a query that had already finished.
const boundary = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  class BoomTest extends CoupElement {
    static tag = 'boom-test'
    static props = { rows: Array }
    constructor() { super(); this.renderCount = 0 }
    template() {
      this.renderCount++
      // Throws when rows is null — exactly the nil-slice-from-JSON case.
      return html`<button>Stop</button><span>${this.rows.map(r => r).join(',')}</span>`
    }
  }
  BoomTest.define()

  const seen = []
  window.addEventListener('coup:render-error', (e) => seen.push(e.detail.tag))

  const el = document.createElement('boom-test')
  el.rows = ['a', 'b']
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))
  const goodHtml = el.innerHTML
  const hasButtonWhenHealthy = !!el.querySelector('button')

  // Break it: the stale DOM must not survive.
  el.rows = null
  await new Promise(r => setTimeout(r, 50))
  const staleButtonSurvived = !!el.querySelector('button')
  const hasMarker = !!el.querySelector('[data-coup-render-error]')

  // Latch: repeated scheduling must not re-throw over and over.
  const countAfterFailure = el.renderCount
  for (let i = 0; i < 5; i++) el._scheduleRender()
  await new Promise(r => setTimeout(r, 50))
  const rendersWhileLatched = el.renderCount - countAfterFailure

  // Recovery: new input clears the latch and the component comes back.
  el.rows = ['x', 'y']
  await new Promise(r => setTimeout(r, 50))
  const recovered = !!el.querySelector('button') && !el.querySelector('[data-coup-render-error]')

  const out = {
    hasButtonWhenHealthy, goodHtml, staleButtonSurvived, hasMarker,
    rendersWhileLatched, recovered, events: seen.length,
  }
  el.remove()
  return out
})

assert(boundary.hasButtonWhenHealthy, 'error boundary: healthy component renders normally')
assert(boundary.staleButtonSurvived === false,
  'error boundary: a throwing render clears the stale DOM instead of leaving clickable controls')
assert(boundary.hasMarker, 'error boundary: a visible, inert marker replaces the failed content')
assert(boundary.rendersWhileLatched === 0,
  `error boundary: latched element stops re-throwing on every scheduled render (got ${boundary.rendersWhileLatched})`)
assert(boundary.recovered, 'error boundary: new props clear the latch and the component recovers')
assert(boundary.events === 1,
  `error boundary: reports the failure once, for an app-level logger (got ${boundary.events})`)

// An explicit render() must also unlatch: a component that renders from
// this.state has no props for the latch to notice changing.
const stateRecovery = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  class StateBoom extends CoupElement {
    static tag = 'state-boom'
    constructor() { super(); this.state = { rows: null } }
    template() { return html`<b>${this.state.rows.length}</b>` }
  }
  StateBoom.define()

  const el = document.createElement('state-boom')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 50))
  const broke = !!el.querySelector('[data-coup-render-error]')

  el.state.rows = [1, 2, 3]
  el.render()
  await new Promise(r => setTimeout(r, 50))
  const out = { broke, text: (el.querySelector('b') || {}).textContent }
  el.remove()
  return out
})
assert(stateRecovery.broke, 'error boundary: state-driven component fails visibly too')
assert(stateRecovery.text === '3',
  `error boundary: explicit render() unlatches a state-driven component (got "${stateRecovery.text}")`)

// The shape that actually shows up in production: a broken value sitting next
// to a ticking one. Every tick is a prop write, so it clears the latch and
// re-renders — and re-fails. Markers must not accumulate and the log must not
// flood. An earlier version appended a fresh marker per tick (10/second) while
// the single-failure tests above stayed green, which is why this one exists.
const repeated = await page.evaluate(async () => {
  const { CoupElement, html } = await import('coup')

  class TickBoom extends CoupElement {
    static tag = 'tick-boom'
    static props = { rows: Array, tick: Number }
    template() { return html`<button>Stop</button><span>${this.rows.map(r => r).join(',')}</span>` }
  }
  TickBoom.define()

  let events = 0
  const onErr = () => events++
  window.addEventListener('coup:render-error', onErr)
  const errs = []
  const realError = console.error
  console.error = (...a) => { errs.push(a[0]) }

  const el = document.createElement('tick-boom')
  el.rows = ['a']
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 40))

  el.rows = null                     // break it, then "tick" ten times
  for (let i = 0; i < 10; i++) {
    el.tick = i
    await new Promise(r => setTimeout(r, 15))
  }
  const duringStorm = {
    markers: el.querySelectorAll('[data-coup-render-error]').length,
    events, consoleErrors: errs.length,
  }

  // A DIFFERENT failure is news and must be reported even mid-storm.
  el.rows = 'not-an-array'           // .map is not a function — new message
  await new Promise(r => setTimeout(r, 30))
  const afterNewError = { events, markers: el.querySelectorAll('[data-coup-render-error]').length }

  // And it still recovers.
  el.rows = ['x']
  await new Promise(r => setTimeout(r, 30))
  const recovered = {
    btn: (el.querySelector('button') || {}).textContent,
    markers: el.querySelectorAll('[data-coup-render-error]').length,
  }

  console.error = realError
  window.removeEventListener('coup:render-error', onErr)
  el.remove()
  return { duringStorm, afterNewError, recovered }
})

assert(repeated.duringStorm.markers === 1,
  `repeated failure: exactly one marker, not one per attempt (got ${repeated.duringStorm.markers})`)
assert(repeated.duringStorm.events === 1,
  `repeated failure: the identical error is reported once, not once per tick (got ${repeated.duringStorm.events})`)
assert(repeated.duringStorm.consoleErrors === 1,
  `repeated failure: console is not flooded either (got ${repeated.duringStorm.consoleErrors})`)
assert(repeated.afterNewError.events === 2,
  `repeated failure: a DIFFERENT error still gets through (got ${repeated.afterNewError.events})`)
assert(repeated.afterNewError.markers === 1,
  `repeated failure: still one marker after a second distinct error (got ${repeated.afterNewError.markers})`)
assert(repeated.recovered.btn === 'Stop' && repeated.recovered.markers === 0,
  `repeated failure: recovers after a storm (btn "${repeated.recovered.btn}", ${repeated.recovered.markers} markers)`)

// A latched element that is detached, fixed while away, then reattached must
// come back. Store notifications are unbound while disconnected, so the update
// that fixes it can arrive when nothing is listening.
const reconnect = await page.evaluate(async () => {
  const { CoupElement, html, Store } = await import('coup')
  const store = new Store({ rows: null })

  class Reconnector extends CoupElement {
    static tag = 'boundary-reconnect-test'
    static subscribe = [store]
    template() { return html`<b>${store.state.rows.length}</b>` }
  }
  Reconnector.define()

  const el = document.createElement('boundary-reconnect-test')
  document.body.appendChild(el)
  await new Promise(r => setTimeout(r, 40))
  const broke = !!el.querySelector('[data-coup-render-error]')

  el.remove()                            // detached: subscription unbound
  store.set({ rows: [1, 2] })            // fixed while nobody is listening
  await new Promise(r => setTimeout(r, 20))
  document.body.appendChild(el)          // back into the tree
  await new Promise(r => setTimeout(r, 40))

  const out = { broke, text: (el.querySelector('b') || {}).textContent,
    marker: !!el.querySelector('[data-coup-render-error]') }
  el.remove()
  return out
})
assert(reconnect.broke, 'reconnect: store-driven component fails visibly')
assert(reconnect.text === '2' && !reconnect.marker,
  `reconnect: a latched element recovers when reattached (got "${reconnect.text}", marker=${reconnect.marker})`)


// Summary
console.log('\n' + (failed ? '❌ SOME TESTS FAILED' : '🎉 All tests passed!'))

await browser.close()
server.close()
process.exit(failed ? 1 : 0)
