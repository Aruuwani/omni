import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../src/config.js';

test('loadConfig reads notificationMode and apiKey from seed.config', () => {
  const seed = {
    config: { notification_mode: 'local_stub', API_KEY: 'super-secret-value' },
  };
  const cfg = loadConfig(seed);
  assert.equal(cfg.notificationMode, 'local_stub');
  assert.equal(cfg.apiKey, 'super-secret-value');
});

test('loadConfig throws a clear error when notification_mode is missing', () => {
  const seed = { config: { API_KEY: 'whatever' } };
  assert.throws(() => loadConfig(seed), /notification_mode/);
});

test('loadConfig throws a clear error when seed.config is missing entirely', () => {
  assert.throws(() => loadConfig({}), /config/);
});

test('config.js source never writes apiKey (or config) to console/stdout', () => {
  // Static self-check: read our own module's source and make sure it does
  // not contain any console.*/process.stdout/process.stderr call, since
  // that is the only way this module could leak the secret-shaped value.
  const configPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'src',
    'config.js'
  );
  const source = readFileSync(configPath, 'utf8');

  const loggingCallPattern = /console\.\w+\s*\(|process\.(stdout|stderr)\.write\s*\(/;
  assert.equal(
    loggingCallPattern.test(source),
    false,
    'src/config.js must never call console.* or process.stdout/stderr.write'
  );
});

test('runtime self-check: calling loadConfig never writes to console', () => {
  // Belt-and-suspenders runtime check: patch console methods, call
  // loadConfig with a secret-shaped apiKey, and confirm nothing was logged.
  const seed = { config: { notification_mode: 'local_stub', API_KEY: 'should-never-be-logged' } };
  const calls = [];
  const originals = {};
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    originals[method] = console[method];
    console[method] = (...args) => {
      calls.push(args);
    };
  }
  try {
    loadConfig(seed);
  } finally {
    for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
      console[method] = originals[method];
    }
  }
  assert.deepEqual(calls, []);
});
