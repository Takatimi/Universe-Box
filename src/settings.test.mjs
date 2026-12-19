import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import {
  ACCENT_SWATCHES,
  APPEARANCE_THEMES,
  DEFAULT_APPEARANCE,
  compositeRgb,
  computeStardustCounts,
  contrastRatio,
  createSettingsController,
  ensureReadableAccentOnDark,
  evaluateSurfaceContrast,
  getThemeAccentSurfaces,
  parseCssColor,
  parseHexRgb,
  pickContrastTextOnAccent,
  resolveAppearance,
} from './appearance.ts'
import * as mock from './mock.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

async function loadTsModule(relPath) {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, relPath)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
  })
  const code = result.outputFiles[0].text
  const encoded = Buffer.from(code, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${encoded}`)
}

const { getSettings, resetAppearance, saveAppearance, setAutostart } = await loadTsModule(
  'native/commands.ts',
)
const {
  assertValidAppearance,
  assertValidAutostartEnabled,
  validateSettingsSnapshot,
} = await loadTsModule('native/validators.ts')

function withMockPyWebview(api, fn) {
  const prevWindow = globalThis.window
  const listeners = new Map()
  globalThis.window = {
    pywebview: { api },
    addEventListener(type, cb) {
      listeners.set(type, cb)
    },
    removeEventListener(type) {
      listeners.delete(type)
    },
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWindow === undefined) {
        delete globalThis.window
      } else {
        globalThis.window = prevWindow
      }
    })
}

test('settings contract: strict validators enforce boolean autostart and 4-field appearance schema', () => {
  // Strict boolean for set_autostart
  assert.doesNotThrow(() => assertValidAutostartEnabled(true, 'set_autostart'))
  assert.doesNotThrow(() => assertValidAutostartEnabled(false, 'set_autostart'))
  for (const bad of [1, 0, 'true', 'false', null, undefined, {}]) {
    assert.throws(
      () => assertValidAutostartEnabled(bad, 'set_autostart'),
      err => err.code === 'INVALID_ARGUMENT',
      `expected INVALID_ARGUMENT for enabled=${String(bad)}`,
    )
  }

  // Full 4-field appearance validation
  const okDefault = assertValidAppearance(
    { theme: 'deep_space', accent: null, stardust_density: 50, soft_motion: true },
    'save_appearance',
  )
  assert.deepEqual(okDefault, DEFAULT_APPEARANCE)

  const okCustom = assertValidAppearance(
    { theme: 'amber', accent: '#38BDF8', stardust_density: 0, soft_motion: false },
    'save_appearance',
  )
  assert.deepEqual(okCustom, {
    theme: 'amber',
    accent: '#38bdf8',
    stardust_density: 0,
    soft_motion: false,
  })

  const badAppearances = [
    null,
    { theme: 'unknown', accent: null, stardust_density: 50, soft_motion: true },
    { theme: 'aurora', accent: '#fff', stardust_density: 50, soft_motion: true },
    { theme: 'aurora', accent: '38bdf8', stardust_density: 50, soft_motion: true },
    { theme: 'aurora', accent: '#zzzzzz', stardust_density: 50, soft_motion: true },
    { theme: 'nebula', accent: null, stardust_density: -1, soft_motion: true },
    { theme: 'nebula', accent: null, stardust_density: 101, soft_motion: true },
    { theme: 'nebula', accent: null, stardust_density: 50.5, soft_motion: true },
    { theme: 'nebula', accent: null, stardust_density: '50', soft_motion: true },
    { theme: 'amber', accent: null, stardust_density: 50, soft_motion: 1 },
    { theme: 'amber', accent: null, stardust_density: 50, soft_motion: 'true' },
    { theme: 'deep_space', accent: null, stardust_density: 50 },
    {
      theme: 'deep_space',
      accent: null,
      stardust_density: 50,
      soft_motion: true,
      extra: 'forbidden',
    },
  ]
  for (const bad of badAppearances) {
    assert.throws(
      () => assertValidAppearance(bad, 'save_appearance'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  // Response snapshot validation
  const snap = validateSettingsSnapshot(
    {
      appearance: { theme: 'aurora', accent: '#2dd4bf', stardust_density: 75, soft_motion: false },
      autostart: { enabled: false, supported: true, conflict: true, error: 'conflict detected' },
    },
    'get_settings',
  )
  assert.equal(snap.appearance.theme, 'aurora')
  assert.equal(snap.autostart.conflict, true)
  assert.equal(snap.autostart.error, 'conflict detected')

  assert.throws(
    () =>
      validateSettingsSnapshot(
        {
          appearance: DEFAULT_APPEARANCE,
          autostart: { enabled: false, supported: true, conflict: 'yes', error: null },
        },
        'get_settings',
      ),
    err => err.code === 'INVALID_RESPONSE',
  )
})

test('settings native commands: unwrap envelopes, enforce positional args, and sanitize errors', async () => {
  const calls = []
  const snapshot = {
    appearance: { theme: 'nebula', accent: '#c084fc', stardust_density: 80, soft_motion: true },
    autostart: { enabled: false, supported: true, conflict: false, error: null },
  }

  await withMockPyWebview(
    {
      get_settings() {
        calls.push(['get_settings'])
        return { ok: true, data: snapshot }
      },
      set_autostart(enabled) {
        calls.push(['set_autostart', enabled])
        return {
          ok: true,
          data: {
            ...snapshot,
            autostart: { ...snapshot.autostart, enabled },
          },
        }
      },
      save_appearance(appearance) {
        calls.push(['save_appearance', appearance])
        return {
          ok: true,
          data: { ...snapshot, appearance },
        }
      },
      reset_appearance() {
        calls.push(['reset_appearance'])
        return {
          ok: true,
          data: {
            appearance: { ...DEFAULT_APPEARANCE },
            autostart: { enabled: true, supported: true, conflict: false, error: null },
          },
        }
      },
    },
    async () => {
      const s1 = await getSettings()
      assert.deepEqual(s1, snapshot)

      const s2 = await setAutostart(true)
      assert.equal(s2.autostart.enabled, true)

      const s3 = await saveAppearance({
        theme: 'amber',
        accent: '#F59E0B',
        stardust_density: 30,
        soft_motion: false,
      })
      assert.equal(s3.appearance.theme, 'amber')
      assert.equal(s3.appearance.accent, '#f59e0b')

      const s4 = await resetAppearance()
      assert.deepEqual(s4.appearance, DEFAULT_APPEARANCE)
      assert.equal(s4.autostart.enabled, true)

      // Strict client-side rejection never hits backend
      const beforeBad = calls.length
      await assert.rejects(
        () => setAutostart(/** @type {any} */ ('true')),
        err => err.code === 'INVALID_ARGUMENT',
      )
      assert.equal(calls.length, beforeBad)
    },
  )

  assert.deepEqual(
    calls.map(c => c[0]),
    ['get_settings', 'set_autostart', 'save_appearance', 'reset_appearance'],
  )

  // Error envelope sanitizes any leaked Windows path
  await withMockPyWebview(
    {
      get_settings() {
        return { ok: true, data: snapshot }
      },
      set_autostart() {
        return {
          ok: false,
          error: { code: 'ACCESS_DENIED', message: 'Denied at C:\\Users\\Test\\Run' },
        }
      },
    },
    async () => {
      await assert.rejects(
        () => setAutostart(true),
        err =>
          err.code === 'ACCESS_DENIED' &&
          !err.message.includes('C:\\Users\\Test') &&
          err.message.includes('<redacted-path>'),
      )
    },
  )
})

test('appearance engine: Deep Space stays baseline, >= 4.5:1 composited contrast holds for all presets & extreme custom accents, stardust density scales cleanly', () => {
  const def = resolveAppearance(DEFAULT_APPEARANCE)
  assert.equal(def.isDefaultDeepSpace, true)
  assert.equal(def.effectiveAccent, '#38bdf8')
  assert.equal(def.canvasGlowInner, 'rgba(139, 92, 246, 0.13)')
  assert.equal(def.canvasGlowMid, 'rgba(56, 189, 248, 0.06)')

  const testAccents = [
    null,
    '#000000',
    '#0a0a0a',
    '#1e293b',
    '#333333',
    '#555555',
    '#777777',
    '#808080',
    '#cccccc',
    '#ffffff',
    '#ff0000',
    '#008000',
    '#0000ff',
    '#8b5cf6',
    '#38bdf8',
    '#2dd4bf',
    '#c084fc',
    '#f59e0b',
    '#fb7185',
  ]
  for (const preset of APPEARANCE_THEMES) {
    const surfaceRgb = parseHexRgb(preset.surfaceDarkHex)
    const surfaces = getThemeAccentSurfaces(preset)
    const modalParsed = parseCssColor(preset.modalBg)
    assert.ok(surfaceRgb && modalParsed)

    // Preset defaults and quick swatches remain unaltered
    const defaultResolved = resolveAppearance({
      theme: preset.id,
      accent: null,
      stardust_density: 50,
      soft_motion: true,
    })
    assert.equal(defaultResolved.readableAccent, preset.defaultAccent)
    for (const swatch of ACCENT_SWATCHES) {
      const swResolved = resolveAppearance({
        theme: preset.id,
        accent: swatch.hex,
        stardust_density: 50,
        soft_motion: true,
      })
      assert.equal(swResolved.readableAccent, swatch.hex)
    }

    const modalDark = compositeRgb(modalParsed.rgb, modalParsed.alpha, surfaceRgb)
    const tabsDark = compositeRgb({ r: 15, g: 23, b: 42 }, 0.72, modalDark)

    for (const accent of testAccents) {
      const resolved = resolveAppearance({
        theme: preset.id,
        accent,
        stardust_density: 50,
        soft_motion: true,
      })
      const readableRgb = parseHexRgb(resolved.readableAccent)
      const onSolidRgb = parseHexRgb(resolved.onAccentText)
      assert.ok(readableRgb && onSolidRgb)

      // Preserve user's selected accent input value unchanged
      assert.equal(resolved.effectiveAccent, accent ?? preset.defaultAccent)
      assert.equal(resolved.cssVars['--ub-accent-raw'], accent ?? preset.defaultAccent)

      // Every actual composited surface in the theme (preview badge, card box, alert hover btn, quick-put) >= 4.5:1
      for (const surface of surfaces) {
        const ratio = evaluateSurfaceContrast(readableRgb, surface)
        assert.ok(
          ratio >= 4.5,
          `Theme ${preset.id} accent ${accent} -> ${resolved.readableAccent} on ${surface.label} contrast ${ratio.toFixed(3)} < 4.5`,
        )
      }

      // Solid accent buttons (save, follow preset active, check badge) >= 4.5:1
      const ratioOnSolid = contrastRatio(onSolidRgb, readableRgb)
      assert.ok(
        ratioOnSolid >= 4.5,
        `Theme ${preset.id} solid text ${resolved.onAccentText} on ${resolved.readableAccent} contrast ${ratioOnSolid.toFixed(3)} < 4.5`,
      )

      // Active tab button (#ffffff text) & active theme card text (#f8fafc name, #cbd5e1 sub) >= 4.5:1
      const activeTabBg = compositeRgb(readableRgb, 0.2, tabsDark)
      assert.ok(
        contrastRatio({ r: 255, g: 255, b: 255 }, activeTabBg) >= 4.5,
        `Theme ${preset.id} active tab text contrast < 4.5 for accent ${accent}`,
      )
      const activeCardBg = compositeRgb(readableRgb, 0.16, modalDark)
      assert.ok(
        contrastRatio(parseHexRgb('#f8fafc'), activeCardBg) >= 4.5,
        `Theme ${preset.id} active theme card title contrast < 4.5 for accent ${accent}`,
      )
      assert.ok(
        contrastRatio(parseHexRgb('#cbd5e1'), activeCardBg) >= 4.5,
        `Theme ${preset.id} active theme card subtitle contrast < 4.5 for accent ${accent}`,
      )
    }
  }

  // QA-41 regression: Aurora + #000000 preview badge composited contrast >= 4.5 while keeping #000000 input
  const auroraBlack = resolveAppearance({
    theme: 'aurora',
    accent: '#000000',
    stardust_density: 50,
    soft_motion: true,
  })
  assert.equal(auroraBlack.effectiveAccent, '#000000')
  assert.equal(auroraBlack.cssVars['--ub-accent-raw'], '#000000')
  assert.notEqual(auroraBlack.readableAccent, '#000000')
  const auroraPreset = APPEARANCE_THEMES.find(t => t.id === 'aurora')
  assert.ok(auroraPreset)
  const auroraBlackRgb = parseHexRgb(auroraBlack.readableAccent)
  assert.ok(auroraBlackRgb)
  for (const surface of getThemeAccentSurfaces(auroraPreset)) {
    const ratio = evaluateSurfaceContrast(auroraBlackRgb, surface)
    assert.ok(
      ratio >= 4.5,
      `QA-41 Aurora #000000 on ${surface.label} contrast ${ratio.toFixed(3)} < 4.5`,
    )
  }

  // Dark custom hex is lifted automatically; self-tinted surface helper respects alpha compositing
  const lifted = ensureReadableAccentOnDark('#050505', '#0a1022', 4.5)
  assert.notEqual(lifted, '#050505')
  const liftedTinted = ensureReadableAccentOnDark('#000000', '#041118', 4.5, 0.16)
  const liftedTintedRgb = parseHexRgb(liftedTinted)
  assert.ok(liftedTintedRgb)
  assert.ok(
    contrastRatio(liftedTintedRgb, compositeRgb(liftedTintedRgb, 0.16, parseHexRgb('#041118'))) >= 4.5,
  )

  // Solid button contrast holds across full 0..255 grayscale including borderline #777777
  assert.equal(pickContrastTextOnAccent('#ffffff'), '#040711')
  assert.equal(pickContrastTextOnAccent('#1e1b4b'), '#ffffff')
  for (let v = 0; v <= 255; v++) {
    const hex = `#${v.toString(16).padStart(2, '0').repeat(3)}`
    const fg = pickContrastTextOnAccent(hex)
    const ratio = contrastRatio(parseHexRgb(fg), parseHexRgb(hex))
    assert.ok(ratio >= 4.5, `pickContrastTextOnAccent(${hex}) -> ${fg} ratio ${ratio.toFixed(3)} < 4.5`)
  }

  // Stardust density mapping
  assert.deepEqual(computeStardustCounts(0, 100, 280), {
    deepCount: 0,
    ringCount: 0,
    extraDeepCount: 0,
    extraRingCount: 0,
  })
  assert.deepEqual(computeStardustCounts(25, 100, 280), {
    deepCount: 50,
    ringCount: 140,
    extraDeepCount: 0,
    extraRingCount: 0,
  })
  assert.deepEqual(computeStardustCounts(50, 100, 280), {
    deepCount: 100,
    ringCount: 280,
    extraDeepCount: 0,
    extraRingCount: 0,
  })
  const full = computeStardustCounts(100, 100, 280)
  assert.equal(full.deepCount, 100)
  assert.equal(full.ringCount, 280)
  assert.equal(full.extraDeepCount, 100)
  assert.equal(full.extraRingCount, 210)
})

test('settings controller: live preview does not persist, cancel reverts, save restores across restart, reset only resets appearance, conflict & error trigger re-read recovery', async () => {
  // Isolated in-memory backend stand-in
  let persisted = {
    appearance: { ...DEFAULT_APPEARANCE },
    autostart: { enabled: false, supported: true, conflict: false, error: null },
  }
  const counts = { get: 0, setAutostart: 0, save: 0, reset: 0 }
  let failNextSetAutostart = false
  let failNextSave = false

  const api = {
    async getSettings() {
      counts.get++
      return {
        appearance: { ...persisted.appearance },
        autostart: { ...persisted.autostart },
      }
    },
    async setAutostart(enabled) {
      counts.setAutostart++
      if (failNextSetAutostart) {
        failNextSetAutostart = false
        const err = new Error('注册表写入被拒绝')
        err.code = 'ACCESS_DENIED'
        throw err
      }
      persisted = {
        ...persisted,
        autostart: { ...persisted.autostart, enabled, error: null },
      }
      return {
        appearance: { ...persisted.appearance },
        autostart: { ...persisted.autostart },
      }
    },
    async saveAppearance(appearance) {
      counts.save++
      if (failNextSave) {
        failNextSave = false
        const err = new Error('磁盘写入失败')
        err.code = 'IO_ERROR'
        throw err
      }
      persisted = {
        ...persisted,
        appearance: { ...appearance },
      }
      return {
        appearance: { ...persisted.appearance },
        autostart: { ...persisted.autostart },
      }
    },
    async resetAppearance() {
      counts.reset++
      persisted = {
        ...persisted,
        appearance: { ...DEFAULT_APPEARANCE },
      }
      return {
        appearance: { ...persisted.appearance },
        autostart: { ...persisted.autostart },
      }
    },
  }

  const ctrl = createSettingsController(api)
  await ctrl.load()
  assert.equal(ctrl.getState().autostart.enabled, false)
  assert.equal(counts.setAutostart, 0, 'autostart must never be toggled automatically')

  // 1. Live preview does NOT write to disk; dark custom hex input (#000000) stays preserved; cancel reverts cleanly
  ctrl.open('appearance')
  ctrl.updateDraft({ theme: 'aurora', accent: '#000000', stardust_density: 85, soft_motion: false })
  assert.equal(counts.save, 0, 'live preview must NOT call saveAppearance')
  assert.equal(ctrl.getEffectiveAppearance().theme, 'aurora')
  assert.equal(ctrl.getEffectiveAppearance().accent, '#000000', 'user chosen #000000 must be preserved')
  assert.equal(ctrl.isAppearanceDirty(), true)

  ctrl.cancel()
  assert.equal(counts.save, 0)
  assert.equal(ctrl.getState().open, false)
  assert.deepEqual(ctrl.getEffectiveAppearance(), DEFAULT_APPEARANCE)

  // 2. Save persists & simulated app restart restores saved appearance
  ctrl.open('appearance')
  ctrl.updateDraft({ theme: 'nebula', accent: '#f59e0b', stardust_density: 20, soft_motion: false })
  const saveRes = await ctrl.saveDraft()
  assert.equal(saveRes.ok, true)
  assert.equal(counts.save, 1)
  assert.equal(ctrl.getState().open, false)

  const restartedCtrl = createSettingsController(api)
  await restartedCtrl.load()
  assert.deepEqual(restartedCtrl.getEffectiveAppearance(), {
    theme: 'nebula',
    accent: '#f59e0b',
    stardust_density: 20,
    soft_motion: false,
  })

  // 3. Explicit autostart toggle + resetAppearance ONLY resets appearance (keeps autostart ON)
  restartedCtrl.open('general')
  const autoRes = await restartedCtrl.toggleAutostart(true)
  assert.equal(autoRes.ok, true)
  assert.equal(restartedCtrl.getState().autostart.enabled, true)

  const resetRes = await restartedCtrl.resetAppearance()
  assert.equal(resetRes.ok, true)
  assert.deepEqual(restartedCtrl.getEffectiveAppearance(), DEFAULT_APPEARANCE)
  assert.equal(
    restartedCtrl.getState().autostart.enabled,
    true,
    'resetAppearance must NOT modify autostart',
  )

  // 4. Autostart failure surfaces error and automatically re-reads actual state
  const getBeforeAutoFail = counts.get
  failNextSetAutostart = true
  const autoFail = await restartedCtrl.toggleAutostart(false)
  assert.equal(autoFail.ok, false)
  assert.ok(restartedCtrl.getState().autostartError)
  assert.equal(
    counts.get,
    getBeforeAutoFail + 1,
    'setAutostart failure must immediately re-read getSettings()',
  )
  assert.equal(
    restartedCtrl.getState().autostart.enabled,
    true,
    'actual persisted autostart state must be restored after failure',
  )

  // 5. Save appearance failure surfaces error and automatically re-reads actual state
  const getBeforeSaveFail = counts.get
  failNextSave = true
  restartedCtrl.open('appearance')
  restartedCtrl.updateDraft({ theme: 'amber', stardust_density: 95 })
  const saveFail = await restartedCtrl.saveDraft()
  assert.equal(saveFail.ok, false)
  assert.ok(restartedCtrl.getState().appearanceError)
  assert.equal(
    counts.get,
    getBeforeSaveFail + 1,
    'saveAppearance failure must immediately re-read getSettings()',
  )
  assert.equal(restartedCtrl.getState().savedAppearance.theme, 'deep_space')
  assert.equal(restartedCtrl.getState().draftAppearance.theme, 'deep_space')

  // 6. Conflict protection blocks enabling autostart without overwriting
  persisted = {
    ...persisted,
    autostart: { enabled: false, supported: true, conflict: true, error: null },
  }
  await restartedCtrl.load()
  const setBeforeConflict = counts.setAutostart
  const conflictRes = await restartedCtrl.toggleAutostart(true)
  assert.equal(conflictRes.ok, false)
  assert.equal(counts.setAutostart, setBeforeConflict, 'conflict protection must refuse enabling')
  assert.match(restartedCtrl.getState().autostartError ?? '', /冲突保护/)
})

test('mock offline preview settings stay strictly in-memory and resetAppearance preserves autostart and workspace assignments', async () => {
  mock.resetMockWorkspace()
  mock.resetMockSettings()

  const init = await mock.getSettings()
  assert.deepEqual(init.appearance, DEFAULT_APPEARANCE)
  assert.deepEqual(init.autostart, {
    enabled: false,
    supported: true,
    conflict: false,
    error: null,
  })

  // Classify a workspace item and enable autostart
  await mock.assignItem('demo-0', 'work')
  await mock.setAutostart(true)
  await mock.saveAppearance({
    theme: 'amber',
    accent: '#f59e0b',
    stardust_density: 90,
    soft_motion: false,
  })

  // Reset appearance ONLY
  const afterReset = await mock.resetAppearance()
  assert.deepEqual(afterReset.appearance, DEFAULT_APPEARANCE)
  assert.equal(afterReset.autostart.enabled, true)

  const ws = await mock.getWorkspace()
  assert.equal(
    ws.items.find(i => i.id === 'demo-0')?.targetId,
    'work',
    'resetAppearance must never touch workspace assignments',
  )

  // Conflict protection in mock
  mock.configureMockAutostartForTest({ enabled: false, conflict: true })
  await assert.rejects(() => mock.setAutostart(true), err => err.code === 'ACCESS_DENIED')

  mock.resetMockWorkspace()
  mock.resetMockSettings()
})

test('UI placement, keyboard/Esc, pause compatibility, and offline preview sync contracts', () => {
  const mainSrc = readFileSync(path.join(rootDir, 'src', 'main.tsx'), 'utf8')
  const styleSrc = readFileSync(path.join(rootDir, 'src', 'style.css'), 'utf8')
  const orbitStageSrc = readFileSync(path.join(rootDir, 'src', 'OrbitStage.tsx'), 'utf8')
  const previewHtml = readFileSync(path.join(rootDir, 'preview', 'preview.html'), 'utf8')

  // Gear button sits strictly between btnAddExternalRail and btnToggleMotion inside .rail-aux-group
  const extIdx = mainSrc.indexOf('id="btnAddExternalRail"')
  const gearIdx = mainSrc.indexOf('id="btnOpenSettings"')
  const pauseIdx = mainSrc.indexOf('id="btnToggleMotion"')
  const footerIdx = mainSrc.indexOf('className="nav-rail-footer"')
  const statusLightIdx = mainSrc.indexOf('resource-pill')

  assert.ok(extIdx > 0 && gearIdx > 0 && pauseIdx > 0 && footerIdx > 0 && statusLightIdx > 0)
  assert.ok(extIdx < gearIdx, 'gear button must be placed below 外部快捷方式')
  assert.ok(gearIdx < pauseIdx, 'gear button must be placed immediately above 暂停')
  assert.ok(pauseIdx < footerIdx && footerIdx < statusLightIdx, 'status light must stay in footer untouched')

  // Escape closes settings panel and reverts unsaved preview
  assert.match(mainSrc, /if\s*\(st\.settings\.open\)[\s\S]*settingsController\.cancel\(\)/)

  // Narrow viewport horizontal rail keeps gear directly before pause (row order matches DOM order)
  assert.match(
    styleSrc,
    /@media\s*\(max-width:\s*520px\)[\s\S]*\.rail-aux-group\s*\{[^}]*flex-direction:\s*row/,
  )
  assert.match(styleSrc, /\.soft-motion-off\s+\.plasma-swirl-a/)

  // Pause compatibility: OrbitStage appearance effect only calls drawNow(), never restarts rAF
  assert.match(
    orbitStageSrc,
    /useEffect\(\(\)\s*=>\s*\{\s*controllerRef\.current\?\.drawNow\(\)/,
  )

  // SettingsPanel copy avoids blanket WCAG claims and states selected color remains unchanged
  const settingsPanelSrc = readFileSync(path.join(rootDir, 'src', 'SettingsPanel.tsx'), 'utf8')
  assert.ok(!/WCAG/i.test(settingsPanelSrc), 'SettingsPanel must not make blanket WCAG claims')
  assert.ok(settingsPanelSrc.includes('已自动调亮文字'))
  assert.ok(settingsPanelSrc.includes('所选颜色不变'))

  // Offline preview contains settings entry, tabs, 4 theme presets, and zero external URLs
  assert.ok(previewHtml.includes('btnOpenSettings'))
  assert.ok(previewHtml.includes('autostartSwitch'))
  assert.ok(previewHtml.includes('appearanceThemeGrid'))
  assert.ok(previewHtml.includes('deep_space'))
  assert.ok(previewHtml.includes('aurora'))
  assert.ok(previewHtml.includes('nebula'))
  assert.ok(previewHtml.includes('amber'))
  assert.ok(!/WCAG/i.test(previewHtml), 'offline preview must be synced without blanket WCAG claims')
})
