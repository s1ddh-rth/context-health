'use strict';

/**
 * Config loader. Detector thresholds are provisional defaults (build-spec 5.6)
 * and must be tunable without editing plugin files. Resolution order, later
 * wins:
 *
 *   1. BUILT_IN_DEFAULTS (below) — guarantees the tool works even if every file
 *      is missing or corrupt.
 *   2. The plugin's own settings.json (${CLAUDE_PLUGIN_ROOT}/settings.json).
 *   3. A user override at ~/.claude/context-health-config.json — where the
 *      phase-3 slash commands write tuned values, so users never edit plugin JSON.
 *
 * Every read is defensive: a missing or corrupt file is skipped, never thrown.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Mirror of settings.json, embedded so detectors never depend on a file existing.
const BUILT_IN_DEFAULTS = {
  enabled: true,
  muted: false,
  context: {
    autocompactBufferTokens: 33000,
    defaultWindowSize: 200000,
  },
  detectors: {
    distraction: {
      enabled: true,
      recentToolCallWindow: 20,
      repetitionRateYellow: 0.30,
      repetitionRateRed: 0.50,
      contextFillYellow: 50,
      contextFillRed: 85,
    },
    confusion: {
      enabled: true,
      // 20, not 10: with a 10-call window the smallest non-zero error rate is
      // 0.10, so a single error tripped the 0.05 yellow. 20 makes it meaningful.
      recentCallWindow: 20,
      activeToolYellow: 30,
      // Precision-first bands from settings.json (0.1.8 retune): 3-4 errors in
      // 20 (0.15-0.20) are yellow, 5+ (>0.20) red. Keep this in step with
      // settings.json — this fallback is used when the plugin settings file is
      // missing or corrupt, and the old 0.05/0.10 bands painted 3 errors red.
      minErrorsToFire: 3,
      toolErrorRateYellow: 0.10,
      toolErrorRateRed: 0.20,
    },
    goalDrift: {
      enabled: true,
      rollingActivityTurns: 5,
      minTurnsBeforeFiring: 3,
      // Calibrated from eval/drift-pairs.json (worker/eval_drift.py): on-goal
      // cosine floor ~0.559, drifted mean ~0.450. yellow 0.55 sits just under the
      // on-goal floor (0 false alarms, 93% recall); red 0.50 catches clear drift
      // at the same 0 false alarms (0.45 was too low to fire usefully).
      cosineSimilarityYellow: 0.55,
      cosineSimilarityRed: 0.50,
      weakAnchorMinTokens: 12,
      weakAnchorThresholdPenalty: 0.05,
    },
    // Merged clash+poisoning. Opt-in, OFF by default; when enabled it uses the
    // user's own API key or a local LLM (no paid tier — the project is
    // open-source). Lands in Phase 3.
    contradiction: {
      enabled: false,
      judge: 'byok',
      model: 'claude-haiku-4-5',
      minTurnsBetweenChecks: 3,
    },
  },
  statusline: {
    showWhenHealthy: true,
    healthyLabel: 'ctx ok',
  },
};

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, override) {
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  if (!isPlainObject(override)) return out;
  for (const key of Object.keys(override)) {
    const ov = override[key];
    if (isPlainObject(ov) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], ov);
    } else {
      out[key] = isPlainObject(ov) ? deepMerge({}, ov) : ov;
    }
  }
  return out;
}

function readJsonFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (_e) {
    return null;
  }
  const start = raw.indexOf('{');
  if (start === -1) return null;
  try {
    const parsed = JSON.parse(raw.slice(start));
    return isPlainObject(parsed) ? parsed : null;
  } catch (_e) {
    return null;
  }
}

function pluginSettingsPath() {
  const root = process.env.CLAUDE_PLUGIN_ROOT || path.join(__dirname, '..', '..');
  return path.join(root, 'settings.json');
}

function userOverridePath() {
  if (process.env.CONTEXT_HEALTH_CONFIG_FILE) return process.env.CONTEXT_HEALTH_CONFIG_FILE;
  return path.join(os.homedir(), '.claude', 'context-health-config.json');
}

function loadConfig() {
  // Start from a deep copy so we never mutate the defaults.
  let cfg = deepMerge({}, BUILT_IN_DEFAULTS);

  const pluginSettings = readJsonFile(pluginSettingsPath());
  if (pluginSettings) cfg = deepMerge(cfg, pluginSettings);

  const userOverride = readJsonFile(userOverridePath());
  if (userOverride) cfg = deepMerge(cfg, userOverride);

  return cfg;
}

module.exports = { loadConfig, deepMerge, BUILT_IN_DEFAULTS };
