const { expect } = require('@playwright/test');
const { createLogger } = require('../utils/logger');
const { TEXT } = require('../utils/constants');
const {
  firstVisibleLocator,
  throwIfBeeceptorBlocked,
  waitForFirstVisibleLocator,
} = require('../utils/helper');

class LoginPage {
  /**
   * Purpose: encapsulate Beeceptor authentication flows.
   * Input: Playwright page instance.
   * Output: reusable business actions for signing in.
   */
  constructor(page) {
    this.page = page;
    this.logger = createLogger('LoginPage');
  }

  /**
   * Purpose: navigate to Beeceptor and normalize the authentication entry point.
   * Input: none.
   * Output: the landing or sign-in page is loaded.
   */
  async goto() {
    this.logger.info('Opening Beeceptor home page');
    await this.page.goto('/');
    await expect(this.page).toHaveURL(/beeceptor\.com/);
    await throwIfBeeceptorBlocked(this.page, 'opening the Beeceptor home page');
  }

  /**
   * Purpose: sign in with Beeceptor credentials, or exit early if already authenticated.
   * Input: email and password.
   * Output: an authenticated session with the dashboard or endpoint entry screen visible.
   */
  async login(email, password) {
    this.logger.info({ email }, 'Starting login flow');

    await this.goto();

    if (await this._isAuthenticated()) {
      this.logger.info('Already authenticated; skipping sign-in form');
      await this._assertAuthenticatedState();
      return;
    }

    await this._ensureSignInFormVisible();
    await this._fillCredentials(email, password);
    await this._submitSignInForm();
    await this._assertLoginSucceeded();
  }

  /**
   * Purpose: determine whether the current session is already authenticated.
   * Input: none.
   * Output: boolean indicating if the dashboard-like experience is already present.
   */
  async _isAuthenticated() {
    return this._hasAnyAuthenticatedSignal();
  }

  /**
   * Purpose: open the sign-in entry from the public Beeceptor page.
   * Input: none.
   * Output: the sign-in form becomes visible.
   */
  async _ensureSignInFormVisible() {
    const emailField = this.page.locator('#email');
    const passwordField = this.page.locator('#password');

    if (
      (await emailField.isVisible().catch(() => false)) ||
      (await passwordField.isVisible().catch(() => false))
    ) {
      this.logger.info('Beeceptor sign-in form is already visible');
      return;
    }

    const signInLink = this.page.getByRole('link', { name: /sign in|log in/i });
    const signInButton = this.page.getByRole('button', { name: /sign in|log in/i });

    if (await signInLink.isVisible().catch(() => false)) {
      this.logger.info('Opening sign-in via link');
      await signInLink.click();
      return;
    }

    if (await signInButton.isVisible().catch(() => false)) {
      this.logger.info('Opening sign-in via button');
      await signInButton.click();
      return;
    }

    throw new Error('Unable to locate a Beeceptor sign-in entry point on the landing page.');
  }

  /**
   * Purpose: populate the authentication form.
   * Input: email and password.
   * Output: the sign-in form contains the supplied credentials.
   */
  async _fillCredentials(email, password) {
    const emailField = this._getEmailField();
    const passwordField = this._getPasswordField();

    await expect(
      emailField,
      'Expected the email field to be visible before typing credentials.'
    ).toBeVisible();
    await expect(
      passwordField,
      'Expected the password field to be visible before typing credentials.'
    ).toBeVisible();

    await emailField.fill(email);
    await passwordField.fill(password);
  }

  /**
   * Purpose: submit the sign-in form with resilient waiting.
   * Input: none.
   * Output: login submission is completed.
   */
  async _submitSignInForm() {
    const submitButton = this._getSubmitButton();

    await expect(
      submitButton,
      'Expected the sign-in submit button to be visible before submission.'
    ).toBeVisible();
    await submitButton.scrollIntoViewIfNeeded().catch(() => undefined);
    await submitButton.click();
    await throwIfBeeceptorBlocked(this.page, 'signing in');
  }

  /**
   * Purpose: verify the session landed on an authenticated Beeceptor surface.
   * Input: none.
   * Output: a post-login assertion passes.
   */
  async _assertLoginSucceeded() {
    await throwIfBeeceptorBlocked(this.page, 'signing in');

    const authenticatedSignal = await waitForFirstVisibleLocator([
      this._getCreateMockServerButton(),
      this._getProfileAvatarButton(),
      this._getSuccessToast(),
    ]);

    await expect(
      authenticatedSignal,
      'Expected Beeceptor to land on the authenticated home screen after login.'
    ).toBeVisible({ timeout: 30_000 });
  }

  /**
   * Purpose: assert the current page is the authenticated Beeceptor home screen.
   * Input: none.
   * Output: a successful assertion against current authenticated-only UI signals.
   */
  async _assertAuthenticatedState() {
    await throwIfBeeceptorBlocked(this.page, 'verifying the authenticated Beeceptor screen');

    const authenticatedSignal = await waitForFirstVisibleLocator([
      this._getCreateMockServerButton(),
      this._getProfileAvatarButton(),
      this._getSuccessToast(),
    ]);

    await expect(
      authenticatedSignal,
      'Expected Beeceptor to remain on an authenticated screen.'
    ).toBeVisible({
      timeout: 30_000,
    });
  }

  /**
   * Purpose: verify whether any authenticated-only Beeceptor UI is visible.
   * Input: none.
   * Output: boolean indicating whether the user is already logged in.
   */
  async _hasAnyAuthenticatedSignal() {
    return Boolean(await this._findAuthenticatedSignal());
  }

  /**
   * Purpose: find the first visible authenticated Beeceptor signal in the current viewport.
   * Input: none.
   * Output: the first visible authenticated locator or null.
   */
  async _findAuthenticatedSignal() {
    return firstVisibleLocator([
      this._getCreateMockServerButton(),
      this._getProfileAvatarButton(),
      this._getSuccessToast(),
    ]);
  }

  /**
   * Purpose: locate the authenticated Beeceptor hero CTA.
   * Input: none.
   * Output: the Create Mock Server button locator.
   */
  _getCreateMockServerButton() {
    return this.page.getByRole('button', { name: /Create Mock Server/i });
  }

  /**
   * Purpose: locate the authenticated profile/avatar button shown in the top navigation.
   * Input: none.
   * Output: the profile avatar button locator.
   */
  _getProfileAvatarButton() {
    return this.page.getByRole('button', { name: /profile|account|avatar|user|@\w+|\d+/i });
  }

  /**
   * Purpose: locate the login success toast rendered after successful authentication.
   * Input: none.
   * Output: the success toast locator.
   */
  _getSuccessToast() {
    return this.page.getByText(TEXT.authSuccess, { exact: true });
  }

  /**
   * Purpose: locate the login email input using the current Beeceptor form structure.
   * Input: none.
   * Output: the email field locator.
   */
  _getEmailField() {
    return this.page
      .getByRole('textbox', { name: /^Email address$/i })
      .or(this.page.locator('#email'))
      .first();
  }

  /**
   * Purpose: locate the login password input using the current Beeceptor form structure.
   * Input: none.
   * Output: the password field locator.
   */
  _getPasswordField() {
    return this.page
      .getByLabel(/^Password$/i)
      .or(this.page.locator('#password'))
      .first();
  }

  /**
   * Purpose: locate the current Beeceptor sign-in submit button.
   * Input: none.
   * Output: the submit button locator.
   */
  _getSubmitButton() {
    return this.page.getByRole('button', { name: 'Sign in', exact: true });
  }
}

module.exports = { LoginPage };
