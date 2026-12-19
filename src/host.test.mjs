import assert from 'node:assert/strict'
import test from 'node:test'
import { connectHost } from './host.ts'

function scenario(search, props = {}) {
  const host = Object.assign(new EventTarget(), { location: { search } }, props)
  const modes = []
  const dispose = connectHost(host, demo => modes.push(demo))
  return { modes, dispose, ready: () => host.dispatchEvent(new Event('pywebviewready')) }
}

test('default and malformed opt-ins wait for a single ready event', () => {
  for (const query of ['', '?mock', '?mock=0', '?mock=true']) {
    const s = scenario(query)
    assert.deepEqual(s.modes, [])
    s.ready()
    s.ready()
    assert.deepEqual(s.modes, [false])
  }
})

test('only an explicit browser demo mounts immediately', () => {
  const s = scenario('?mock=1')
  assert.deepEqual(s.modes, [true])
  s.ready()
  assert.deepEqual(s.modes, [true, false])
})

test('WebView2 and injected Python APIs both suppress mock before ready', () => {
  for (const props of [{chrome:{webview:{}}}, {pywebview:{api:{}}}]) {
    const s = scenario('?mock=1', props)
    assert.deepEqual(s.modes, [])
    s.ready()
    assert.deepEqual(s.modes, [false])
  }
})

test('disposed entry does not run', () => {
  const s = scenario('')
  s.dispose()
  s.ready()
  assert.deepEqual(s.modes, [])
})

test('already complete API supports late module load without duplicate sessions', () => {
  const api = { get_workspace() {}, assign_item() {}, launch_item() {} }
  const s = scenario('?mock=1', {pywebview:{api}})
  assert.deepEqual(s.modes, [false])
  s.ready()
  assert.deepEqual(s.modes, [false])
})

test('cold-start: delayed pywebview.api injection auto-mounts without manual refresh or duplicate mount', async () => {
  const host = Object.assign(new EventTarget(), {
    location: { search: '' },
    chrome: { webview: {} },
  })
  const modes = []
  const dispose = connectHost(host, demo => modes.push(demo))
  assert.deepEqual(modes, [])

  // Simulate pywebviewready missed before bundle load, and API finishing injection 70ms later
  await new Promise(r => setTimeout(r, 30))
  host.pywebview = {
    api: { get_workspace() {}, assign_item() {}, launch_item() {} },
  }
  await new Promise(r => setTimeout(r, 150))

  assert.deepEqual(modes, [false])
  // Late pywebviewready after poll-based mount must not trigger a duplicate session
  host.dispatchEvent(new Event('pywebviewready'))
  assert.deepEqual(modes, [false])
  dispose()
})

test('cold-start: disposing before delayed API injection cancels polling and never mounts', async () => {
  const host = Object.assign(new EventTarget(), {
    location: { search: '' },
    chrome: { webview: {} },
  })
  const modes = []
  const dispose = connectHost(host, demo => modes.push(demo))
  dispose()

  host.pywebview = {
    api: { get_workspace() {}, assign_item() {}, launch_item() {} },
  }
  await new Promise(r => setTimeout(r, 120))
  assert.deepEqual(modes, [])
})
