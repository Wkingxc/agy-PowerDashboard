// Ordered browser asset manifest for AGY PowerDashboard unified panel UI.
// server.mjs concatenates these files into /styles.css and /app.js (classic script for plugin:// compatibility).

export const UI_CSS_FILES = Object.freeze([
  'styles/tokens.css',
  'styles/layout.css',
  'styles/settings.css',
]);

export const UI_JS_FILES = Object.freeze([
  'icons.js',
  'i18n-client.js',
  'api-client.js',
  'state.js',
  'views/overview-view.js',
  'views/session-view.js',
  'views/requests-view.js',
  'views/quota-view.js',
  'views/fingerprint-view.js',
  'views/settings-view.js',
  'app.js',
]);
