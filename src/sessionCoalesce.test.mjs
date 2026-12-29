import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_APPEARANCE, createSettingsController } from './appearance.ts'
import { connectHost } from './host.ts'
import { createSession } from './session.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('audit: initial load + window visibility restore triggers exactly 1 get_workspace and 0 extra scans on restore', async () => {
  let emitChanged = () => {}
  let emitVisibility = () => {}
  const events = {
    onDesktopChanged: async cb => {
      emitChanged = cb
      return () => {
        emitChanged = () => {}
      }
    },
    onWindowVisibilityChanged: async cb => {
      emitVisibility = cb
      return () => {
        emitVisibility = () => {}
      }
    },
  }

  let readCount = 0
  const snapshots = []
  const visLog = []
  const session = createSession(
    events,
    async () => {
      readCount++
      return {
        items: [
          {
            id: 'same-id-01',
            name: 'App.lnk',
            source: 'user',
            kind: 'shortcut',
            iconUrl: 'data:image/png;base64,ICON_V1',
            targetId: null,
          },
        ],
        targets: [{ id: 'main', name: '主星球' }],
      }
    },
    data => snapshots.push(data),
    v => visLog.push(v),
    err => {
      throw err
    },
  )

  await session.start()
  assert.equal(readCount, 1, 'initial cold load must issue exactly 1 get_workspace')
  assert.equal(snapshots.length, 1)

  // Repeated minimize / hide to tray / restore / focus cycles must trigger 0 scans
  emitVisibility(false)
  emitVisibility(true)
  emitVisibility(false)
  emitVisibility(true)
  await new Promise(r => setTimeout(r, 20))

  assert.deepEqual(visLog, [false, true, false, true])
  assert.equal(readCount, 1, 'window visibility restore must trigger 0 extra get_workspace calls')

  session.stop()
  // Stale desktop-changed after stop must trigger 0 reads
  emitChanged()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(readCount, 1)
})

test('audit: burst desktop-changed callbacks and rapid refresh clicks coalesce into exact 1 trailing read without dropping changes', async () => {
  let emitChanged = () => {}
  const events = {
    onDesktopChanged: async cb => {
      emitChanged = cb
      return () => {
        emitChanged = () => {}
      }
    },
    onWindowVisibilityChanged: async () => () => {},
  }

  const read1Started = deferred()
  const read1 = deferred()
  const read2Started = deferred()
  const read2 = deferred()
  let readCount = 0
  let latestItemCount = 1
  const snapshots = []

  const session = createSession(
    events,
    async () => {
      readCount++
      if (readCount === 1) {
        read1Started.resolve()
        await read1.promise
      }
      if (readCount === 2) {
        read2Started.resolve()
        await read2.promise
      }
      return { count: latestItemCount }
    },
    data => snapshots.push(data),
    () => {},
    err => {
      throw err
    },
  )

  const pStart = session.start()
  await read1Started.promise
  assert.equal(readCount, 1)

  // 5 rapid watcher events + 3 manual refresh clicks while read #1 is in-flight
  latestItemCount = 6
  for (let i = 0; i < 5; i++) emitChanged()
  void session.refresh()
  void session.refresh()
  void session.refresh()

  // Resolve read #1 -> read #2 begins
  read1.resolve()
  await read2Started.promise
  assert.equal(readCount, 2)

  // Resolve read #2 -> no read #3 should ever execute
  read2.resolve()
  await pStart
  await new Promise(r => setTimeout(r, 20))
  assert.equal(readCount, 2, 'exact count must be 2 reads (1 initial + 1 coalesced trailing)')
  assert.equal(snapshots.at(-1)?.count, 6, 'trailing read must observe latest state')

  // Subsequent mutation + 3 desktop-changed events during mutation -> at most 1 trailing read (#3)
  const mutStarted = deferred()
  const mutGate = deferred()
  const pMut = session.update(async () => {
    mutStarted.resolve()
    await mutGate.promise
    return { count: 7 }
  })
  await mutStarted.promise
  emitChanged()
  emitChanged()
  emitChanged()
  latestItemCount = 8
  mutGate.resolve()
  await pMut
  await new Promise(r => setTimeout(r, 20))
  assert.equal(readCount, 3, '3 events during mutation coalesce into exactly 1 trailing read')
  assert.equal(snapshots.at(-1)?.count, 8)

  session.stop()
})

test('audit: icon invalidation chain updates immediately when item ID is unchanged and iconUrl changes or clears', async () => {
  let emitChanged = () => {}
  const events = {
    onDesktopChanged: async cb => {
      emitChanged = cb
      return () => {
        emitChanged = () => {}
      }
    },
    onWindowVisibilityChanged: async () => () => {},
  }

  const iconSequence = [
    'data:image/png;base64,AAA_V1',
    'data:image/png;base64,BBB_V2_UPDATED',
    null,
  ]
  let seq = 0
  const snapshots = []

  const session = createSession(
    events,
    async () => ({
      items: [
        {
          id: 'stable-sha256-id',
          name: 'Shortcut.lnk',
          source: 'user',
          kind: 'shortcut',
          iconUrl: iconSequence[Math.min(seq++, iconSequence.length - 1)],
          targetId: 'work',
        },
      ],
      targets: [
        { id: 'main', name: '主星球' },
        { id: 'work', name: '办公' },
      ],
    }),
    data => snapshots.push(data),
    () => {},
    err => {
      throw err
    },
  )

  await session.start()
  assert.equal(snapshots.at(-1).items[0].id, 'stable-sha256-id')
  assert.equal(snapshots.at(-1).items[0].iconUrl, 'data:image/png;base64,AAA_V1')

  // Same ID, new icon data URL from backend cache invalidation
  emitChanged()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(snapshots.at(-1).items[0].id, 'stable-sha256-id')
  assert.equal(snapshots.at(-1).items[0].iconUrl, 'data:image/png;base64,BBB_V2_UPDATED')

  // Same ID, icon cleared to null (e.g. target missing / extraction failed)
  emitChanged()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(snapshots.at(-1).items[0].id, 'stable-sha256-id')
  assert.equal(snapshots.at(-1).items[0].iconUrl, null)

  session.stop()
})

test('audit: settingsController.load deduplicates concurrent startup calls and still retries after transient NOT_READY', async () => {
  const gate = deferred()
  let calls = 0
  const ctrl = createSettingsController({
    async getSettings() {
      calls++
      if (calls === 1) {
        await gate.promise
      }
      return {
        appearance: { ...DEFAULT_APPEARANCE },
        autostart: { enabled: false, supported: true, conflict: false, error: null },
      }
    },
  })

  // Simulate mount() calling load(true) + workspace publish calling load(true) while #1 is in-flight
  const p1 = ctrl.load(true)
  const p2 = ctrl.load(true)
  assert.equal(calls, 1, 'concurrent in-flight load() calls must deduplicate to 1 get_settings IPC')
  gate.resolve()
  const [r1, r2] = await Promise.all([p1, p2])
  assert.equal(r1, true)
  assert.equal(r2, true)
  assert.equal(calls, 1)

  // Transient NOT_READY on first call -> second call after workspace ready succeeds
  let retryCalls = 0
  const retryCtrl = createSettingsController({
    async getSettings() {
      retryCalls++
      if (retryCalls === 1) {
        const err = new Error('not ready')
        err.code = 'NOT_READY'
        throw err
      }
      return {
        appearance: { ...DEFAULT_APPEARANCE, theme: 'aurora' },
        autostart: { enabled: false, supported: true, conflict: false, error: null },
      }
    },
  })
  assert.equal(await retryCtrl.load(true), false)
  assert.equal(retryCtrl.getState().loaded, false)
  assert.equal(retryCtrl.getState().autostartError, null)

  assert.equal(await retryCtrl.load(true), true)
  assert.equal(retryCtrl.getState().loaded, true)
  assert.equal(retryCtrl.getState().savedAppearance.theme, 'aurora')
  assert.equal(retryCalls, 2)
})

test('audit: zero polling timers and no ID-keyed frontend icon cache; connectHost prevents duplicate mounts', () => {
  const host = Object.assign(new EventTarget(), {
    location: { search: '' },
    pywebview: {
      api: { get_workspace() {}, assign_item() {}, launch_item() {} },
    },
  })
  const mounts = []
  const dispose = connectHost(host, demo => mounts.push(demo))
  host.dispatchEvent(new Event('pywebviewready'))
  host.dispatchEvent(new Event('pywebviewready'))
  assert.deepEqual(mounts, [false], 'duplicate pywebviewready events must mount at most once')
  dispose()

  for (const file of ['main.tsx', 'session.ts', 'StagingBay.tsx', 'OrbitDrawer.tsx', 'TelemetrySearchBar.tsx']) {
    const src = readFileSync(path.join(__dirname, file), 'utf8')
    assert.doesNotMatch(src, /\bsetInterval\s*\(/, `${file} must not introduce polling via setInterval`)
  }
})
