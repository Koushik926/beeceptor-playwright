const { expect } = require('@playwright/test');
const { createLogger } = require('../utils/logger');
const { EndpointPage } = require('./EndpointPage');
const { TEXT } = require('../utils/constants');
const {
  buildConsoleUrl,
  escapeRegExp,
  firstVisibleLocator,
  throwIfBeeceptorBlocked,
  waitForFirstVisibleLocator,
} = require('../utils/helper');

class DashboardPage {
  /**
   * Purpose: own Beeceptor dashboard-level workflows such as endpoint creation and reuse.
   * Input: Playwright page instance.
   * Output: business actions that can transition into an endpoint dashboard.
   */
  constructor(page) {
    this.page = page;
    this.logger = createLogger('DashboardPage');
  }

  /**
   * Purpose: load the authenticated Beeceptor dashboard surface.
   * Input: none.
   * Output: Beeceptor dashboard/home view is loaded and verified.
   */
  async open() {
    this.logger.info('Opening Beeceptor authenticated home');
    await this.page.goto('/');
    await this._assertAuthenticatedHome();
  }

  /**
   * Purpose: create a new endpoint or reuse an existing one if Beeceptor reports it already exists.
   * Input: endpoint name.
   * Output: an EndpointPage instance for the requested endpoint.
   */
  async createOrReuseEndpoint(endpointName) {
    this.logger.info({ endpointName }, 'Creating or reusing Beeceptor mock server');

    await this.open();

    if (await this._isEndpointConsoleOpen(endpointName)) {
      this.logger.info(
        { endpointName },
        'Mock server console already open; reusing existing mock server'
      );
      return new EndpointPage(this.page, endpointName);
    }

    const nameInput = this._getMockServerNameInput();
    const createButton = this._getCreateMockServerButton();

    await expect(
      nameInput,
      'Expected the mock server name input to be visible before creating the server.'
    ).toBeVisible();
    await expect(
      createButton,
      'Expected the Create Mock Server button to be visible before creating the server.'
    ).toBeVisible();

    await nameInput.fill(endpointName);
    await createButton.click();
    await throwIfBeeceptorBlocked(this.page, `creating or opening mock server "${endpointName}"`);

    if (await this._hasAlreadyExistsMessage()) {
      this.logger.info(
        { endpointName },
        'Mock server already exists; opening the existing console'
      );
      await this._openExistingEndpointConsole(endpointName);
      return new EndpointPage(this.page, endpointName);
    }

    await this._assertEndpointCreated(endpointName);
    return new EndpointPage(this.page, endpointName);
  }

  /**
   * Purpose: navigate directly to an endpoint console when the name is already known.
   * Input: endpoint name.
   * Output: the endpoint console is opened and verified.
   */
  async openEndpointConsole(endpointName) {
    this.logger.info({ endpointName }, 'Opening mock server console');
    await this._openExistingEndpointConsole(endpointName);
    await this._assertEndpointCreated(endpointName);
    return new EndpointPage(this.page, endpointName);
  }

  /**
   * Purpose: locate the endpoint name input using accessibility-first candidates.
   * Input: none.
   * Output: a locator for the first supported endpoint name input.
   */
  _getMockServerNameInput() {
    return this.page.getByRole('main').getByRole('textbox').first();
  }

  /**
   * Purpose: locate the Create Mock Server button using accessible naming.
   * Input: none.
   * Output: a locator for the action button that starts mock-server creation.
   */
  _getCreateMockServerButton() {
    return this.page.getByRole('button', { name: /Create Mock Server/i });
  }

  /**
   * Purpose: assert that the authenticated dashboard or home surface is visible.
   * Input: none.
   * Output: a visible post-condition for the dashboard entry screen.
   */
  async _assertAuthenticatedHome() {
    await throwIfBeeceptorBlocked(this.page, 'opening the authenticated Beeceptor home');

    const authenticatedSignal = await waitForFirstVisibleLocator([
      this._getCreateMockServerButton(),
      this._getMockServerNameInput(),
      this.page.getByRole('button', { name: /profile|account|avatar|user|@\w+|\d+/i }),
      this.page.getByText(TEXT.authSuccess, { exact: true }),
    ]);

    await expect(
      authenticatedSignal,
      'Expected the Beeceptor authenticated home screen to be visible.'
    ).toBeVisible({
      timeout: 30_000,
    });
  }

  /**
   * Purpose: detect whether the browser is already showing the requested endpoint console.
   * Input: endpoint name.
   * Output: boolean indicating whether the console is already open.
   */
  async _isEndpointConsoleOpen(endpointName) {
    const urlMatches = this.page.url().includes(`/console/${endpointName}`);
    const mockRulesVisible = this.page.getByRole('button', { name: /mock rules/i });
    const endpointTitleVisible = this.page.getByText(
      new RegExp(`#?${escapeRegExp(endpointName)}`, 'i')
    );

    return (
      urlMatches ||
      (await mockRulesVisible.isVisible().catch(() => false)) ||
      (await endpointTitleVisible.isVisible().catch(() => false))
    );
  }

  /**
   * Purpose: verify that endpoint creation or reuse finished successfully.
   * Input: endpoint name.
   * Output: the endpoint console is ready for rule management.
   */
  async _assertEndpointCreated(endpointName) {
    await throwIfBeeceptorBlocked(this.page, `opening endpoint console "${endpointName}"`);

    const endpointSignal = await waitForFirstVisibleLocator([
      this.page.getByRole('button', { name: /mock rules/i }),
      this.page.getByRole('button', { name: /proxy setup/i }),
      this.page
        .locator('[data-bs-target=".allRules"]')
        .filter({ hasText: /mock rules/i })
        .first(),
      this.page.getByText(new RegExp(escapeRegExp(endpointName), 'i')),
      this.page.getByText(/loading configuration/i),
    ]);

    await expect(
      endpointSignal,
      `Expected the endpoint console for "${endpointName}" to be visible after creation or reuse.`
    ).toBeVisible({ timeout: 30_000 });

    await expect(
      this.page,
      `Expected the URL to include the endpoint console path for "${endpointName}".`
    ).toHaveURL(/\/console\//);
  }

  /**
   * Purpose: handle the existing-endpoint path without relying on the creation form outcome.
   * Input: endpoint name.
   * Output: browser navigates to the existing endpoint console.
   */
  async _openExistingEndpointConsole(endpointName) {
    const targetUrl = buildConsoleUrl(endpointName);
    await this.page.goto(targetUrl);
  }

  /**
   * Purpose: locate the current authenticated Beeceptor home signal.
   * Input: none.
   * Output: the first visible authenticated locator or null.
   */
  async _findAuthenticatedHomeSignal() {
    return firstVisibleLocator([
      this._getCreateMockServerButton(),
      this._getMockServerNameInput(),
      this.page.getByRole('button', { name: /profile|account|avatar|user|@\w+|\d+/i }),
      this.page.getByText(TEXT.authSuccess, { exact: true }),
    ]);
  }

  /**
   * Purpose: detect whether Beeceptor reported that the endpoint already exists.
   * Input: none.
   * Output: boolean indicating whether an existing-endpoint message is visible.
   */
  async _hasAlreadyExistsMessage() {
    const patterns = [/already exists/i, /name.*taken/i, /duplicate/i, /try another name/i];

    for (const pattern of patterns) {
      const text = this.page.getByText(pattern);
      if (await text.isVisible().catch(() => false)) {
        return true;
      }
    }

    return false;
  }
}

module.exports = { DashboardPage };
