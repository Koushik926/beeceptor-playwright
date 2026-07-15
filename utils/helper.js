const { expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { TEXT } = require('./constants');

/**
 * Purpose: escape dynamic text before putting it into a regular expression.
 * Input: raw string.
 * Output: regex-safe string.
 */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: build a compact unique suffix for endpoint and rule names.
 * Input: none.
 * Output: a collision-resistant short string.
 */
function createUniqueSuffix() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Purpose: create a Beeceptor-safe endpoint name from a configured base name.
 * Input: the base endpoint name from configuration.
 * Output: a valid endpoint name with a unique suffix.
 */
function createEndpointName(baseName) {
  const normalizedBase = String(baseName)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .replace(/-+/g, '-');

  const uniqueSuffix = createUniqueSuffix()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  const separator = '-';
  const maxBaseLength = 40 - separator.length - uniqueSuffix.length;
  const trimmedBase = normalizedBase.slice(0, Math.max(5, maxBaseLength));

  return `${trimmedBase}${separator}${uniqueSuffix}`.slice(0, 40);
}

/**
 * Purpose: load a JSON fixture from the fixtures directory.
 * Input: fixture file name relative to the repository root.
 * Output: parsed JSON data.
 */
function readJsonFixture(fileName) {
  const fixturePath = path.resolve(__dirname, '..', 'fixtures', fileName);
  return JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
}

/**
 * Purpose: return the first locator that is visible from a list of candidates.
 * Input: an array of Playwright locators in preference order.
 * Output: the first visible locator or null when none are visible.
 */
async function firstVisibleLocator(locators) {
  for (const locator of locators) {
    // Ensure the locator is resolved if it's a promise.
    const resolvedLocator = await Promise.resolve(locator);

    if (!resolvedLocator) {
      continue;
    }

    // Check visibility without throwing an error if not visible.
    if (await resolvedLocator.isVisible().catch(() => false)) {
      return resolvedLocator;
    }
  }

  return null;
}

/**
 * Purpose: wait until at least one locator from a list becomes visible.
 * Input: an array of Playwright locators and an optional timeout in milliseconds.
 * Output: the first visible locator or throws if none become visible within the timeout.
 */
async function waitForFirstVisibleLocator(locators, timeoutMs = 30_000) {
  let visibleLocator = null;

  // Using expect.poll to repeatedly check for visibility until one locator is found or timeout.
  await expect
    .poll(
      async () => {
        visibleLocator = await firstVisibleLocator(locators);
        return Boolean(visibleLocator);
      },
      {
        timeout: timeoutMs,
        message: `None of the provided locators became visible within ${timeoutMs}ms.`,
      }
    )
    .toBe(true);

  return visibleLocator;
}

/**
 * Purpose: detect Beeceptor throttling and endpoint-cap messages before locator waits time out.
 * Input: Playwright page and the action being performed for context.
 * Output: throws a clear infrastructure error when Beeceptor blocks the flow.
 */
async function throwIfBeeceptorBlocked(page, action = 'the current action') {
  // Using getByText with a combined regex for multiple block messages.
  const blockMessage = page
    .getByText(
      new RegExp(
        `${escapeRegExp(TEXT.rateLimitMessage)}|too many requests|maximum limit of creating endpoints|high number of connection attempts|paused access`,
        'i'
      )
    )
    .first();

  // Check if the block message is visible without waiting indefinitely.
  if (await blockMessage.isVisible().catch(() => false)) {
    const visibleText = await blockMessage.textContent().catch(() => TEXT.rateLimitMessage);
    throw new Error(
      `Beeceptor blocked ${action}: ${String(visibleText).trim()}. Wait for the Beeceptor rate limit to clear or reuse an existing endpoint.`
    );
  }
}

/**
 * Purpose: trigger a freshly created mock rule, retrying briefly while Beeceptor's public edge
 * catches up with a rule that was just saved through the console UI.
 * Input: a Playwright APIRequestContext, the request path/options, and optional retry tuning.
 * Output: the first response that isn't Beeceptor's "nothing is configured" default/a 5xx.
 *
 * Saving a rule in the console confirms instantly, but the public endpoint that serves live
 * traffic can take a moment to pick it up — observed directly as a transient 503 followed by a
 * successful match roughly a second after save. A single immediate request therefore sometimes
 * still hits the default "nothing configured" response or a transient error even though the rule
 * is genuinely in place.
 */
async function postUntilRuleMatches(
  apiContext,
  path,
  options,
  { attempts = 5, delayMs = 1000 } = {}
) {
  let lastResponse;
  let lastBody;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await apiContext.post(path, options);
    const body = await response.text();
    const status = response.status();

    const isDefaultResponse = /nothing is configured for this request path/i.test(body);
    const isThrottled = status === 429 || /too many requests/i.test(body);

    // A 429 is a 4xx, not a 5xx, and its body never contains "nothing is configured" — the
    // original "status < 500 && !isDefaultResponse" check would have treated a rate-limit
    // response as a successful match. Require an actual 2xx/3xx instead.
    if (status < 400 && !isDefaultResponse) {
      return response;
    }

    lastResponse = response;
    lastBody = body;

    // Beeceptor's free plan enforces a fixed daily request quota per endpoint, not a short
    // sliding-window throttle — once it's hit, no amount of in-run backoff/retrying will make
    // a subsequent request succeed, and every extra attempt only wastes more of the same
    // exhausted quota. Fail fast instead of retrying out the remaining attempts.
    if (isThrottled) {
      throw new Error(
        `Beeceptor rate-limited "${path}" (daily per-endpoint request quota exhausted). ` +
          `Body: ${String(body).slice(0, 200)}`
      );
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  throw new Error(
    `Beeceptor never matched the rule for "${path}" after ${attempts} attempts. ` +
      `Last status: ${lastResponse?.status()}, body: ${String(lastBody).slice(0, 200)}`
  );
}

/**
 * Purpose: build the public Beeceptor endpoint URL from the known endpoint name.
 * Input: endpoint name.
 * Output: public endpoint URL.
 */
function buildPublicEndpointUrl(endpointName) {
  return `https://${endpointName}.free.beeceptor.com`;
}

/**
 * Purpose: build the Beeceptor console URL for an endpoint.
 * Input: endpoint name.
 * Output: console URL.
 */
function buildConsoleUrl(endpointName) {
  return `https://app.beeceptor.com/console/${endpointName}`;
}

module.exports = {
  buildConsoleUrl,
  buildPublicEndpointUrl,
  createEndpointName,
  createUniqueSuffix,
  escapeRegExp,
  firstVisibleLocator,
  postUntilRuleMatches,
  readJsonFixture,
  throwIfBeeceptorBlocked,
  waitForFirstVisibleLocator,
};
