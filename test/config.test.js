'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-cfg-root-'));
const OVERRIDE = path.join(os.tmpdir(), 'ch-cfg-override-' + process.pid + '.json');

process.env.CLAUDE_PLUGIN_ROOT = ROOT;
process.env.CONTEXT_HEALTH_CONFIG_FILE = OVERRIDE;

const { loadConfig, BUILT_IN_DEFAULTS } = require('../bin/lib/config.js');
const { detectConfusion } = require('../bin/lib/confusion.js');

function clearFiles() {
  try { fs.rmSync(path.join(ROOT, 'settings.json'), { force: true }); } catch (_e) {}
  try { fs.rmSync(OVERRIDE, { force: true }); } catch (_e) {}
}
test.beforeEach(clearFiles);
test.after(() => { clearFiles(); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) {} });

test('loadConfig falls back to built-in defaults with no files present', () => {
  const cfg = loadConfig();
  assert.equal(cfg.context.autocompactBufferTokens, 33000);
  assert.equal(cfg.detectors.distraction.repetitionRateYellow, 0.30);
});

test('fallback defaults keep the precision-first confusion bands when settings.json is missing', () => {
  // With no settings file the built-in defaults are all that protect the user
  // from false alarms. They must match the retuned bands in settings.json: three
  // errors in 20 calls (0.15) is yellow, not red.
  const cfg = loadConfig();
  assert.equal(cfg.detectors.confusion.minErrorsToFire, 3);
  assert.equal(cfg.detectors.confusion.toolErrorRateYellow, 0.10);
  assert.equal(cfg.detectors.confusion.toolErrorRateRed, 0.20);

  const recentCalls = Array.from({ length: 20 }, (_, i) => ({ isError: i < 3 }));
  const r = detectConfusion(
    { activeToolCount: 5, recentCalls },
    cfg.detectors.confusion,
  );
  assert.equal(r.severity, 'yellow');

  // Guard against the two copies drifting apart again.
  const shipped = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'settings.json'), 'utf8'),
  ).detectors.confusion;
  for (const key of [
    'recentCallWindow',
    'activeToolYellow',
    'minErrorsToFire',
    'toolErrorRateYellow',
    'toolErrorRateRed',
  ])
    assert.equal(
      BUILT_IN_DEFAULTS.detectors.confusion[key],
      shipped[key],
      key,
    );
});

test('loadConfig reads the plugin settings.json', () => {
  fs.writeFileSync(path.join(ROOT, 'settings.json'), JSON.stringify({
    detectors: { distraction: { repetitionRateYellow: 0.99 } },
  }));
  const cfg = loadConfig();
  assert.equal(cfg.detectors.distraction.repetitionRateYellow, 0.99);
  // untouched keys still come from defaults
  assert.equal(cfg.detectors.distraction.repetitionRateRed, 0.50);
});

test('user override file deep-merges over plugin settings', () => {
  fs.writeFileSync(path.join(ROOT, 'settings.json'), JSON.stringify({
    detectors: { confusion: { activeToolYellow: 30 } },
  }));
  fs.writeFileSync(OVERRIDE, JSON.stringify({
    detectors: { confusion: { activeToolYellow: 45 } },
  }));
  const cfg = loadConfig();
  assert.equal(cfg.detectors.confusion.activeToolYellow, 45);
});

test('corrupt settings.json is ignored, defaults survive', () => {
  fs.writeFileSync(path.join(ROOT, 'settings.json'), 'not json at all');
  const cfg = loadConfig();
  assert.equal(cfg.detectors.distraction.repetitionRateYellow, 0.30);
});

test('BUILT_IN_DEFAULTS is self-contained (has every detector block)', () => {
  assert.ok(BUILT_IN_DEFAULTS.detectors.distraction);
  assert.ok(BUILT_IN_DEFAULTS.detectors.confusion);
  assert.ok(BUILT_IN_DEFAULTS.context);
});

test('merging never mutates BUILT_IN_DEFAULTS', () => {
  fs.writeFileSync(OVERRIDE, JSON.stringify({ detectors: { distraction: { repetitionRateYellow: 0.01 } } }));
  loadConfig();
  assert.equal(BUILT_IN_DEFAULTS.detectors.distraction.repetitionRateYellow, 0.30);
});
