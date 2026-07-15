const DEFAULT_TIMEOUT_MS = 15_000;
const NAVIGATION_TIMEOUT_MS = 30_000;
const API_TIMEOUT_MS = 30_000;

const ROUTES = {
  appHome: '/',
  consoleHome: '/console',
};

const TEXT = {
  authSuccess: 'Success! You are logged in.',
  createMockServer: 'Create Mock Server',
  rateLimitMessage: 'Too many requests, please try again later.',
  mockRules: 'Mock rules',
  additionalRuleTypes: 'Additional Rule Types',
  createProxyOrCallout: 'Create Proxy or Callout',
  saveCalloutRule: 'Save Callout Rule',
  newRule: 'New Rule',
  rulesEnabled: 'Rules enabled',
  loginHeading: 'Sign in',
  mockRulesHeading: 'Mock Rules',
};

const PAYLOAD_MODES = {
  forwardOriginalPayload: 'Forward original payload',
  buildCustomPayload: 'Build a custom payload',
};

const BEHAVIOR_OPTIONS = {
  synchronous: 'Wait for target response (synchronous)',
  asynchronous: 'Return an immediate mock response (asynchronous)',
};

const HTTP_METHODS = {
  get: 'GET',
  post: 'POST',
  put: 'PUT',
  patch: 'PATCH',
  delete: 'DELETE',
};

module.exports = {
  API_TIMEOUT_MS,
  BEHAVIOR_OPTIONS,
  DEFAULT_TIMEOUT_MS,
  HTTP_METHODS,
  NAVIGATION_TIMEOUT_MS,
  PAYLOAD_MODES,
  ROUTES,
  TEXT,
};
