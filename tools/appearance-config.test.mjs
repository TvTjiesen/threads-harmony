import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { test } from 'node:test';

const modelSource = readFileSync(new URL('../app/entry/src/main/ets/model/AppearanceConfig.ets', import.meta.url), 'utf8');
const resourceStubSource = 'const $r = (name) => ({ name });\n';
const model = await import(`data:text/javascript,${encodeURIComponent(resourceStubSource + stripTypeScriptTypes(modelSource))}`);
const timelineSource = readFileSync(new URL('../app/entry/src/main/ets/pages/Timeline.ets', import.meta.url), 'utf8');
const settingsSource = readFileSync(new URL('../app/entry/src/main/ets/components/SettingsPane.ets', import.meta.url), 'utf8');
const abilitySource = readFileSync(new URL('../app/entry/src/main/ets/entryability/EntryAbility.ets', import.meta.url), 'utf8');
const colorResources = ['base', 'dark'].map((mode) => ({
  mode,
  entries: JSON.parse(readFileSync(new URL(`../app/entry/src/main/resources/${mode}/element/color.json`, import.meta.url), 'utf8')).color
}));

function extractTimelineMethods(start, end) {
  const first = timelineSource.indexOf(start);
  const last = timelineSource.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, `cannot extract Timeline methods between ${start} and ${end}`);
  return timelineSource.slice(first, last).replace(/^  private /gm, '  ');
}

function relativeLuminance(hex) {
  assert.match(hex, /^#[0-9A-F]{6}$/i);
  const channels = hex.slice(1).match(/../g).map((channel) => {
    const value = Number.parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(first, second) {
  const values = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function makeStore(initial = {}) {
  const persisted = new Map(Object.entries(initial));
  const pending = new Map();
  let failFlush = false;
  let holdFlush = false;
  let releaseFlush;
  const writes = [];
  const store = {
    async get(key, fallback) {
      return persisted.has(key) ? persisted.get(key) : fallback;
    },
    async put(key, value) {
      writes.push([key, value]);
      pending.set(key, value);
    },
    async flush() {
      if (holdFlush) {
        await new Promise((resolve) => { releaseFlush = resolve; });
      }
      if (failFlush) {
        throw new Error('storage unavailable');
      }
      for (const [key, value] of pending) persisted.set(key, value);
      pending.clear();
    },
    persisted,
    pending,
    writes,
    setFailFlush(value) { failFlush = value; },
    holdNextFlush() { holdFlush = true; },
    release() { holdFlush = false; releaseFlush?.(); }
  };
  return store;
}

const timelineMethods = extractTimelineMethods('  private isDarkTheme(', '  private animationTriggerFor(');
const colors = {
  COLOR_MODE_NOT_SET: 0,
  COLOR_MODE_LIGHT: 1,
  COLOR_MODE_DARK: 2
};

function createTimeline(store, options = {}) {
  const colorModeCalls = [];
  const applicationContext = {
    setColorMode(mode) { colorModeCalls.push(mode); }
  };
  const hostContext = options.hostContext === false ? undefined : {
    getApplicationContext: () => applicationContext
  };
  const uiContext = { getHostContext: () => hostContext };
  const preferences = {
    async getPreferences(context, parameters) {
      assert.equal(context, hostContext);
      assert.equal(parameters.name, 'timeline_display');
      return store;
    }
  };
  const TimelineHarness = vm.runInNewContext(stripTypeScriptTypes(`class TimelineHarness {
    themeMode = 'system';
    themeAccent = 'ink';
    motionStyle = 'fluid';
    systemColorMode = ${colors.COLOR_MODE_LIGHT};
    appearanceReady = false;
    appearanceSaving = false;
    appearanceWarning = '';
    resetCount = 0;
    animationTriggers = [0, 1];
    getUIContext() { return uiContext; }
    resetMotionFeedback() { this.resetCount++; this.animationTriggers = [-1, -1]; }
    ${timelineMethods}
  }
  TimelineHarness;`), {
    uiContext,
    preferences,
    DISPLAY_PREFERENCES: 'timeline_display',
    ConfigurationConstant: { ColorMode: colors },
    ...model
  });
  return { page: new TimelineHarness(), colorModeCalls, hostContext };
}

test('appearance configuration exposes every mode and preset and normalizes invalid stored values', () => {
  assert.deepEqual(model.THEME_MODE_OPTIONS.map((option) => [option.id, option.label]), [
    ['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']
  ]);
  assert.deepEqual(model.ACCENT_PALETTES.map((palette) => [palette.id, palette.label, palette.description]), [
    ['ink', '暖墨纸感', '沉稳克制的暖纸与墨色'],
    ['teal', '松青温纸', '温润纸底与松青强调色'],
    ['crimson', '绯红经典', '经典绯红高亮与清晰层次'],
    ['slate', '雾蓝清境', '清朗雾蓝与冷静阅读氛围']
  ]);
  assert.deepEqual(model.MOTION_PRESETS.map((preset) => [preset.id, preset.label, preset.description,
    preset.durationMs, preset.pageAnimated, preset.bounceEnabled]), [
    ['fluid', '灵动自然', '自然弹性与连贯页面转场', 320, true, true],
    ['gentle', '柔和舒缓', '从容舒缓的过渡节奏与轻柔反馈', 440, true, true],
    ['crisp', '干脆利落', '干脆利落的直达响应，无多余回弹', 220, true, false]
  ]);
  assert.deepEqual([
    model.normalizeThemeMode('dark'), model.normalizeThemeMode('light'), model.normalizeThemeMode('system'),
    model.normalizeThemeMode('invalid'), model.normalizeThemeMode(undefined), model.normalizeThemeMode({})
  ], ['dark', 'light', 'system', 'system', 'system', 'system']);
  assert.deepEqual([
    model.normalizeThemeAccent('teal'), model.normalizeThemeAccent('crimson'), model.normalizeThemeAccent('slate'),
    model.normalizeThemeAccent('ink'), model.normalizeThemeAccent('invalid'), model.normalizeThemeAccent(undefined),
    model.normalizeThemeAccent({})
  ], ['teal', 'crimson', 'slate', 'ink', 'ink', 'ink', 'ink']);
  assert.deepEqual([
    model.normalizeMotionStyle('gentle'), model.normalizeMotionStyle('crisp'), model.normalizeMotionStyle('fluid'),
    model.normalizeMotionStyle('invalid'), model.normalizeMotionStyle(undefined), model.normalizeMotionStyle({})
  ], ['gentle', 'crisp', 'fluid', 'fluid', 'fluid', 'fluid']);
  for (const palette of model.ACCENT_PALETTES) {
    assert.equal(model.accentPaletteOf(palette.id).id, palette.id);
  }
  for (const preset of model.MOTION_PRESETS) {
    assert.equal(model.motionPresetOf(preset.id).id, preset.id);
  }
});

test('light and dark color resources share all keys and every accent pair meets 4.5:1 contrast', () => {
  const themeKeys = model.ACCENT_PALETTES.flatMap((palette) => [
    `theme_accent_${palette.id}`, `theme_on_accent_${palette.id}`
  ]).sort();
  assert.equal(themeKeys.length, 8);
  assert.deepEqual(colorResources[0].entries.map((entry) => entry.name).sort(),
    colorResources[1].entries.map((entry) => entry.name).sort());
  for (const { mode, entries } of colorResources) {
    assert.deepEqual(entries.filter((entry) => entry.name.startsWith('theme_')).map((entry) => entry.name).sort(),
      themeKeys, `${mode} must contain all eight theme resource keys exactly once`);
    const resources = new Map(entries.map((entry) => [entry.name, entry.value]));
    for (const palette of model.ACCENT_PALETTES) {
      assert.ok(contrastRatio(resources.get(`theme_accent_${palette.id}`), resources.get(`theme_on_accent_${palette.id}`)) >= 4.5,
        `${palette.id} ${mode} accent must meet 4.5:1`);
    }
  }
});

test('appearance colors use resource references and normalization returns explicit literals for strict ArkTS', () => {
  assert.doesNotMatch(modelSource, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(modelSource, /return\s+raw\b/);
  for (const palette of model.ACCENT_PALETTES) {
    assert.deepEqual(Object.keys(palette).sort(), ['description', 'id', 'label']);
    for (const prefix of ['theme_accent', 'theme_on_accent']) {
      assert.ok(modelSource.includes(`$r('app.color.${prefix}_${palette.id}')`));
    }
    assert.deepEqual(model.accentColorResource(palette.id), { name: `app.color.theme_accent_${palette.id}` });
    assert.deepEqual(model.onAccentColorResource(palette.id), { name: `app.color.theme_on_accent_${palette.id}` });
  }
  assert.match(modelSource, /export function accentColorResource\(accent: ThemeAccent\): Resource/);
  assert.match(modelSource, /export function onAccentColorResource\(accent: ThemeAccent\): Resource/);
  assert.match(timelineSource, /private activeAccentColor\(\): Resource\s*\{\s*return accentColorResource\(this\.themeAccent\);/);
  assert.match(timelineSource, /private activeOnAccentColor\(\): Resource\s*\{\s*return onAccentColorResource\(this\.themeAccent\);/);
  for (const source of [modelSource, timelineSource, settingsSource]) {
    assert.doesNotMatch(source, /\b(?:accentColorFor|onAccentColorFor)\b/);
  }
});

test('Timeline loads saved appearance, restores it after restart and follows the system color mode', async () => {
  const store = makeStore({
    [model.THEME_MODE_KEY]: 'dark', [model.THEME_ACCENT_KEY]: 'teal', [model.MOTION_STYLE_KEY]: 'crisp'
  });
  const { page, colorModeCalls } = createTimeline(store);
  await page.loadAppearancePreferences();
  assert.deepEqual([page.themeMode, page.themeAccent, page.motionStyle, page.appearanceReady], ['dark', 'teal', 'crisp', true]);
  assert.equal(page.isDarkTheme(), true);
  assert.deepEqual(page.activeAccentColor(), { name: 'app.color.theme_accent_teal' });
  assert.deepEqual(page.activeOnAccentColor(), { name: 'app.color.theme_on_accent_teal' });
  assert.deepEqual(colorModeCalls, [colors.COLOR_MODE_DARK]);
  assert.equal(page.allowsMotionFeedback(), false);
  assert.equal(page.allowsPageTransition(), true);

  const restarted = createTimeline(store);
  await restarted.page.loadAppearancePreferences();
  assert.deepEqual([restarted.page.themeMode, restarted.page.themeAccent, restarted.page.motionStyle], ['dark', 'teal', 'crisp']);
  assert.deepEqual(restarted.colorModeCalls, [colors.COLOR_MODE_DARK]);

  restarted.page.themeMode = 'system';
  restarted.page.systemColorMode = colors.COLOR_MODE_DARK;
  assert.equal(restarted.page.isDarkTheme(), true);
  restarted.page.systemColorMode = colors.COLOR_MODE_LIGHT;
  assert.equal(restarted.page.isDarkTheme(), false);
});

test('appearance changes apply immediately, map color modes and persist all three preferences', async () => {
  const store = makeStore();
  const { page, colorModeCalls } = createTimeline(store);
  page.appearanceReady = true;
  page.animationTriggers = [1, 2];
  const pending = page.saveAppearancePreferences('dark', 'crimson', 'crisp');
  assert.deepEqual([page.themeMode, page.themeAccent, page.motionStyle], ['dark', 'crimson', 'crisp']);
  assert.equal(page.appearanceSaving, true);
  assert.deepEqual(Array.from(page.animationTriggers), [-1, -1], 'crisp clears outstanding bounce triggers immediately');
  assert.deepEqual(colorModeCalls, [colors.COLOR_MODE_DARK]);
  assert.deepEqual(page.activeAccentColor(), { name: 'app.color.theme_accent_crimson' });
  assert.deepEqual(page.activeOnAccentColor(), { name: 'app.color.theme_on_accent_crimson' });
  await pending;
  assert.deepEqual(Array.from(store.persisted.entries()).sort(), [
    [model.MOTION_STYLE_KEY, 'crisp'], [model.THEME_ACCENT_KEY, 'crimson'], [model.THEME_MODE_KEY, 'dark']
  ]);
  assert.equal(page.appearanceSaving, false);
  assert.deepEqual(colorModeCalls, [colors.COLOR_MODE_DARK]);

  await page.saveAppearancePreferences('system', 'slate', 'gentle');
  assert.equal(colorModeCalls.at(-1), colors.COLOR_MODE_NOT_SET);
  await page.saveAppearancePreferences('light', 'ink', 'fluid');
  assert.equal(colorModeCalls.at(-1), colors.COLOR_MODE_LIGHT);
  assert.equal(page.allowsMotionFeedback(), true);
  assert.equal(page.allowsPageTransition(), true);
});

test('appearanceSaving serializes concurrent UI writes and storage failures keep the active selection', async () => {
  const store = makeStore();
  store.holdNextFlush();
  const { page, colorModeCalls } = createTimeline(store);
  page.appearanceReady = true;
  const firstWrite = page.saveAppearancePreferences('dark', 'teal', 'gentle');
  assert.deepEqual([page.themeMode, page.themeAccent, page.motionStyle], ['dark', 'teal', 'gentle']);
  await new Promise(setImmediate);
  assert.equal(page.appearanceSaving, true);
  const concurrentWrite = page.saveAppearancePreferences('light', 'crimson', 'crisp');
  await concurrentWrite;
  assert.deepEqual([page.themeMode, page.themeAccent, page.motionStyle], ['dark', 'teal', 'gentle']);
  assert.equal(store.writes.length, 3, 'the in-flight write owns the storage lock');
  store.release();
  await firstWrite;
  assert.equal(page.appearanceSaving, false);
  assert.deepEqual(colorModeCalls, [colors.COLOR_MODE_DARK]);

  store.setFailFlush(true);
  await page.saveAppearancePreferences('light', 'crimson', 'crisp');
  assert.deepEqual([page.themeMode, page.themeAccent, page.motionStyle], ['light', 'crimson', 'crisp']);
  assert.equal(page.appearanceSaving, false);
  assert.equal(page.appearanceWarning, '偏好未能保存，本次仍然生效。');
  assert.deepEqual(page.activeAccentColor(), { name: 'app.color.theme_accent_crimson' });
  assert.equal(colorModeCalls.at(-1), colors.COLOR_MODE_LIGHT);
});

test('SettingsPane exposes wrapped 48 vp appearance choices, status text and no reduce-motion control', () => {
  assert.match(settingsSource, /import \{ LengthMetrics \} from '@kit\.ArkUI';/);
  assert.doesNotMatch(settingsSource, /settings-reduce-motion-toggle|减少动效|reduceMotion|systemReducesMotion|AccessibilityKit/);
  assert.doesNotMatch(settingsSource, /\bisDark\b/);
  assert.doesNotMatch(timelineSource, /\bisDark\s*:/);
  for (const property of ['themeMode', 'themeAccent', 'motionStyle', 'appearanceReady', 'appearanceSaving', 'appearanceWarning']) {
    assert.match(settingsSource, new RegExp(`@Prop ${property}:`));
  }
  for (const control of ['ThemeModeChoice', 'ThemeAccentChoice', 'MotionStyleChoice']) {
    const start = settingsSource.indexOf(`  ${control}(`);
    const end = settingsSource.indexOf('\n  @Builder', start + 4);
    const builder = settingsSource.slice(start, end);
    assert.match(builder, /constraintSize\(\{ minHeight: 48, maxWidth: '100%' \}\)/);
    assert.match(builder, /enabled\(this\.appearanceReady && !this\.appearanceSaving\)/);
  }
  assert.equal((settingsSource.match(/Flex\(\{ wrap: FlexWrap\.Wrap, space: \{ main: LengthMetrics\.vp\(8\), cross: LengthMetrics\.vp\(8\) \} \}\)/g) ?? []).length, 3);
  assert.match(settingsSource, /id\('settings-theme-mode-' \+ option\.id\)/);
  assert.match(settingsSource, /id\('settings-theme-accent-' \+ option\.id\)/);
  assert.match(settingsSource, /id\('settings-motion-' \+ option\.id\)/);
  assert.match(settingsSource, /id\('settings-theme-accent-desc'\)/);
  assert.match(settingsSource, /id\('settings-motion-desc'\)/);
  assert.match(settingsSource, /Circle\(\)\.width\(12\)\.height\(12\)\.fill\(accentColorResource\(option\.id\)\)/);
  for (const hint of ['正在读取本机偏好…', '正在写入本机偏好…', '更改后自动保存到本机。']) {
    assert.ok(settingsSource.includes(hint));
  }
  assert.match(settingsSource, /Text\(this\.appearanceWarning\)/);
  assert.match(settingsSource, /backgroundColor\(accentColorResource\(this\.themeAccent\)\)/);
  assert.match(settingsSource, /fontColor\(onAccentColorResource\(this\.themeAccent\)\)/);
});

test('EntryAbility publishes system color changes and Timeline persists preferences under timeline_display', () => {
  assert.match(abilitySource, /import \{ Configuration, ConfigurationConstant, UIAbility \} from '@kit\.AbilityKit'/);
  assert.match(abilitySource, /AppStorage\.setOrCreate\('timelineColorMode', config\.colorMode \?\? this\.context\.config\.colorMode \?\?\s+ConfigurationConstant\.ColorMode\.COLOR_MODE_LIGHT\)/);
  assert.match(timelineSource, /@StorageProp\('timelineColorMode'\) private systemColorMode: number = ConfigurationConstant\.ColorMode\.COLOR_MODE_LIGHT/);
  assert.match(timelineSource, /const DISPLAY_PREFERENCES = 'timeline_display'/);
  assert.match(timelineSource, /store\.put\(THEME_MODE_KEY, mode\)[\s\S]*store\.put\(THEME_ACCENT_KEY, accent\)[\s\S]*store\.put\(MOTION_STYLE_KEY, style\)/);
  assert.match(timelineSource, /\.setColorMode\(colorMode\)/);
  assert.doesNotMatch(timelineSource, /@kit\.AccessibilityKit|REDUCE_MOTION_KEY|systemReducesMotion|watchingSystemMotion|systemMotionListener/);
});
