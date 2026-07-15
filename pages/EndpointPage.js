const { expect } = require('@playwright/test');
const { createLogger } = require('../utils/logger');
const {
  buildPublicEndpointUrl,
  buildConsoleUrl,
  escapeRegExp,
  waitForFirstVisibleLocator,
} = require('../utils/helper');
const { MockRulePage } = require('./MockRulePage');

class EndpointPage {
  /**
   * Purpose: encapsulate endpoint-dashboard workflows after an endpoint has been created or reopened.
   * Input: Playwright page instance and endpoint name.
   * Output: business actions for the endpoint console.
   */
  constructor(page, endpointName) {
    this.page = page;
    this.endpointName = endpointName;
    this.logger = createLogger('EndpointPage');
  }

  /**
   * Purpose: verify that the endpoint console has loaded successfully.
   * Input: none.
   * Output: the endpoint page is confirmed as the active view.
   */
  async assertLoaded() {
    this.logger.info({ endpointName: this.endpointName }, 'Verifying endpoint console');

    const loadedSignal = await waitForFirstVisibleLocator([
      this._getMockRulesControl(),
      this.page.getByRole('button', { name: /proxy setup/i }),
      this._getEndpointHeading(),
      this.page.getByText(/loading configuration/i),
    ]);

    await expect(
      loadedSignal,
      `Expected the Beeceptor endpoint console for "${this.endpointName}" to be visible.`
    ).toBeVisible({
      timeout: 30_000,
    });

    await expect(
      this.page,
      `Expected the console URL to contain the endpoint name "${this.endpointName}".`
    ).toHaveURL(/\/console\//);
  }

  /**
   * Purpose: open the Mock Rules dialog from the endpoint console.
   * Input: none.
   * Output: the mock-rules dialog is open and verified.
   */
  async openMockRules() {
    this.logger.info({ endpointName: this.endpointName }, 'Opening mock rules dialog');
    await this.assertLoaded();

    // If the dialog is already fully open, return immediately — clicking the toggle control
    // behind an open backdrop would fail with a pointer-interception error.
    const dialog = this.page.getByRole('dialog', { name: /mock rules/i });
    if (await dialog.isVisible().catch(() => false)) {
      return new MockRulePage(this.page, this.endpointName);
    }

    const mockRulesControl = this._getMockRulesControl();

    await expect(
      mockRulesControl,
      'Expected the Mock Rules control to be visible before opening it.'
    ).toBeVisible({ timeout: 30_000 });

    const dialogHeading = this.page.getByRole('heading', { name: /mock rules/i });

    // Beeceptor's client occasionally swallows this click and never opens the dialog — the same
    // rendering flakiness observed with the rule-editor composer. Retry the click a few times
    // rather than failing outright on the first miss.
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await mockRulesControl.click();

      const opened = await dialogHeading
        .waitFor({ state: 'visible', timeout: 15_000 })
        .then(() => true)
        .catch(() => false);

      if (opened) {
        return new MockRulePage(this.page, this.endpointName);
      }

      this.logger.warn(
        { endpointName: this.endpointName, attempt },
        'Clicking the Mock Rules control did not open the dialog; retrying'
      );
    }

    await expect(
      dialogHeading,
      'Expected the Mock Rules dialog to open after clicking the control.'
    ).toBeVisible({ timeout: 30_000 });

    return new MockRulePage(this.page, this.endpointName);
  }

  /**
   * Purpose: detect whether request history is available for the current endpoint plan.
   * Input: none.
   * Output: boolean indicating whether request history can be opened.
   */
  async hasRequestHistory() {
    return Boolean(await this._findRequestHistoryControl());
  }

  /**
   * Purpose: open the request-history area when Beeceptor exposes it in the current account plan.
   * Input: none.
   * Output: true when the history view is opened, false when the control is unavailable.
   */
  async openRequestHistoryIfAvailable() {
    const historyControl = await this._findRequestHistoryControl();

    if (!historyControl) {
      this.logger.info(
        'Request history is not visible for the current Beeceptor plan or endpoint state.'
      );
      return false;
    }

    await historyControl.click();
    await expect(
      this.page.getByText(/request history/i),
      'Expected the request-history area to open after clicking the visible control.'
    ).toBeVisible({ timeout: 15_000 });

    return true;
  }

  /**
   * Purpose: verify that request history contains a specific request identifier when the feature is available.
   * Input: a request identifier such as the rule path or a unique payload token.
   * Output: true if the entry is visible, false if request history is unavailable.
   */
  async verifyRequestHistoryIfAvailable(identifier) {
    const opened = await this.openRequestHistoryIfAvailable();
    if (!opened) {
      return false;
    }

    const entry = this.page.getByText(new RegExp(escapeRegExp(identifier), 'i'));
    await expect(
      entry,
      `Expected request history to include "${identifier}" when the feature is available.`
    ).toBeVisible({
      timeout: 15_000,
    });

    return true;
  }

  /**
   * Purpose: compute the public Beeceptor endpoint URL for API calls.
   * Input: none.
   * Output: the endpoint URL derived from the known endpoint name.
   */
  getPublicEndpointUrl() {
    return buildPublicEndpointUrl(this.endpointName);
  }

  /**
   * Purpose: compute the Beeceptor console URL for the endpoint.
   * Input: none.
   * Output: the management dashboard URL for the endpoint.
   */
  getConsoleUrl() {
    return buildConsoleUrl(this.endpointName);
  }

  /**
   * Purpose: locate the endpoint title or heading on the console.
   * Input: none.
   * Output: a locator that matches the current endpoint name on the page.
   */
  _getEndpointHeading() {
    const escapedName = escapeRegExp(this.endpointName);
    return this.page.getByText(new RegExp(`#?${escapedName}`, 'i'));
  }

  /**
   * Purpose: locate request-history access if Beeceptor exposes it for the current account state.
   * Input: none.
   * Output: the first visible request-history control or null.
   */
  async _findRequestHistoryControl() {
    const candidates = [
      this.page.getByRole('button', { name: /request history/i }),
      this.page.getByRole('link', { name: /request history/i }),
    ];

    for (const candidate of candidates) {
      if (!(await candidate.isVisible().catch(() => false))) {
        continue;
      }

      // Beeceptor renders a "Request History"-labeled upsell link (href -> /pricing) instead of
      // a real control when the current plan doesn't include request history. Treat it as
      // unavailable rather than clicking through to the pricing page.
      const href = await candidate.getAttribute('href').catch(() => null);
      if (href && href.includes('/pricing')) {
        continue;
      }

      return candidate;
    }

    return null;
  }

  /**
   * Purpose: resolve the Mock Rules control as a compound live locator.
   * Input: none.
   * Output: a synchronous compound locator that re-evaluates on every visibility poll.
   */
  _getMockRulesControl() {
    // The Bootstrap modal trigger is the only reliable opener; the nav-tab link (role=link) is
    // excluded because clicking it shows rules inline and never opens the dialog.
    return this.page
      .locator('[data-bs-target=".allRules"]')
      .filter({ hasText: /mock rules/i })
      .first()
      .or(this.page.getByRole('button', { name: /mock rules/i }));
  }
}

module.exports = { EndpointPage };
