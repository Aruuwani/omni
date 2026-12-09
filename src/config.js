// Loads local runtime configuration from seed data.
//
// IMPORTANT: apiKey (and anything else under seed.config) must never be
// logged, printed, or written into any committed file. This module does not
// console.log/print/serialize the config object or its apiKey value anywhere,
// including for debugging. Keep it that way.

/**
 * Build the app config from a seed object.
 *
 * @param {{ config?: { notification_mode?: string, API_KEY?: string } }} seed
 * @returns {{ notificationMode: string, apiKey: string | undefined }}
 */
export function loadConfig(seed) {
  if (!seed || typeof seed !== 'object') {
    throw new Error('loadConfig: seed must be an object with a "config" property');
  }

  const rawConfig = seed.config;
  if (!rawConfig || typeof rawConfig !== 'object') {
    throw new Error('loadConfig: seed.config is missing');
  }

  const notificationMode = rawConfig.notification_mode;
  if (!notificationMode) {
    throw new Error('loadConfig: seed.config.notification_mode is missing');
  }

  return {
    notificationMode,
    apiKey: rawConfig.API_KEY,
  };
}
