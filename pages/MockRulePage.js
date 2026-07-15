const { expect } = require('@playwright/test');
const { createLogger } = require('../utils/logger');
const { HTTP_METHODS, BEHAVIOR_OPTIONS, PAYLOAD_MODES } = require('../utils/constants');
const { escapeRegExp } = require('../utils/helper');

class MockRulePage {
  /**
   * Purpose: own the mock-rule composer and rule lifecycle actions for an endpoint.
   * Input: Playwright page instance and endpoint name.
   * Output: business operations for creating, saving, verifying, and deleting callout rules.
   */
  constructor(page, endpointName) {
    this.page = page;
    this.endpointName = endpointName;
    this.logger = createLogger('MockRulePage');
    // Simplified to rely on the dialog role and name.
    this.rulesDialog = this.page.getByRole('dialog', { name: /mock rules/i });
    // Beeceptor keeps several rule-editor templates (legacy proxy editor, CRUD editor, plain
    // rule editor with gRPC support) in the DOM alongside the current "v2" callout composer,
    // switching visibility via Vue rather than removing the inactive ones. Non-role locators
    // (ids, labels, placeholders) aren't filtered by visibility the way role locators are, so
    // an unscoped lookup can resolve to a stray element from one of those other templates and
    // trip a strict-mode violation. Scoping every composer lookup to this container keeps them
    // out of reach.
    this.calloutEditor = this.rulesDialog.locator('.v2-callout-editor');
  }

  /**
   * Purpose: verify the mock-rules dialog is currently visible.
   * Input: none.
   * Output: the dialog visibility is asserted.
   */
  async assertOpen() {
    await this._assertDialogReady();

    // The #createNew button is the New Rule main button; unique in the dialog when fully loaded.
    // Only rule *creation* needs this: Beeceptor removes #createNew from the DOM once the
    // free-plan 3-rule cap is reached, so deletion must not wait on it (see _assertDialogReady).
    await expect(
      this.rulesDialog.locator('#createNew'),
      'Expected the New Rule button (#createNew) to be visible (dialog fully loaded).'
    ).toBeVisible({ timeout: 30_000 });
  }

  /**
   * Purpose: verify the dialog itself is open and recover from a broken render, without requiring
   * the #createNew control. Beeceptor hides #createNew once the free-plan rule cap is reached, so
   * gating rule deletion on it (the only way to get back under the cap) would deadlock cleanup.
   * Input: none.
   * Output: the dialog is confirmed open, with any broken-template glitch already recovered from.
   */
  async _assertDialogReady() {
    await expect(this.rulesDialog, 'Expected the Mock Rules dialog to be open.').toBeVisible({
      timeout: 30_000,
    });
    await expect(
      this.rulesDialog.getByRole('heading', { name: /^Mock Rules$/i }),
      'Expected the Mock Rules dialog heading to be visible.'
    ).toBeVisible();

    // Beeceptor's client occasionally fails to compile this dialog's Vue template and renders
    // the literal, unresolved markup ("{{filteredRules.length}} rules matched") instead of the
    // real rules list -- the same class of rendering glitch already handled for the callout
    // composer in _openCreateCalloutComposer. Left unhandled here, every caller of assertOpen
    // (rule creation, deletion, pre-test cleanup) fails outright, and the rules that a failed
    // cleanup couldn't remove pile up toward the free plan's 3-rule cap on the next run.
    const brokenTemplateMarker = this.rulesDialog.getByText(/\{\{\s*filteredRules/i);
    if (await brokenTemplateMarker.isVisible().catch(() => false)) {
      this.logger.warn(
        { endpointName: this.endpointName },
        'Mock Rules dialog rendered a broken Vue template; reloading to recover'
      );
      const mockRulesControl = this.page
        .locator('[data-bs-target=".allRules"]')
        .filter({ hasText: /mock rules/i })
        .first()
        .or(this.page.getByRole('button', { name: /mock rules/i }));
      await this.page.reload();
      await mockRulesControl.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
      await mockRulesControl.click().catch(() => undefined);
      await expect(
        this.rulesDialog,
        'Expected the Mock Rules dialog to reopen after reload.'
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        this.rulesDialog.getByRole('heading', { name: /^Mock Rules$/i }),
        'Expected the Mock Rules dialog heading to be visible after reload.'
      ).toBeVisible();
    }
  }

  /**
   * Purpose: create a callout rule by composing all rule sections from a configuration object.
   * Input: rule configuration with request, behavior, callout, and description properties.
   * Output: a saved rule row is visible in the rules list.
   */
  async createHttpCalloutRule(config) {
    const rule = this._normalizeConfig(config);

    this.logger.info({ endpointName: this.endpointName, rule }, 'Creating HTTP Callout rule');

    await this.assertOpen();
    await this._openCreateCalloutComposer();
    await this._configureRequestMatching(rule.request);
    await this._configureSynchronousResponse(rule.behavior);
    await this._configureCallout(rule.callout, rule.behavior.mode);
    await this._configureRuleMetadata(rule.description);
    await this.saveRule(rule);
    await this._assertRuleSaved(rule);
  }

  /**
   * Purpose: save the current callout rule configuration.
   * Input: optional rule object for post-save assertions.
   * Output: the rule composer is submitted.
   */
  async saveRule(rule) {
    // Beeceptor's v2 callout composer labels this button plain "Save" (id="saveV2Callout"),
    // not "Save Callout Rule" — the older proxy/CRUD editors have their own "Save" buttons
    // (ids saveProxy/saveCrud) but those editors stay display:none while this one is open.
    const saveButton = this.rulesDialog
      .locator('#saveV2Callout')
      .or(this.rulesDialog.getByRole('button', { name: /^save$/i }));
    await expect(saveButton, 'Expected the Save button to be visible before saving.').toBeVisible({
      timeout: 15_000,
    });

    await saveButton.click();

    // Saving a v2 callout rule returns to the rules list within the same Mock Rules dialog —
    // it does not close the dialog. Forcing it closed with Escape here (as this code used to)
    // dismisses the rule list along with it, so a page-wide search for the saved row afterward
    // never finds it: the row only exists inside that now-dismissed dialog. Wait for the
    // composer itself to go away instead, and keep the row search scoped to the still-open dialog.
    await expect(
      this.calloutEditor,
      'Expected the callout composer to close after saving.'
    ).toBeHidden({ timeout: 30_000 });

    if (rule?.request?.path) {
      // The method and path render as adjacent sibling elements (<span>POST</span><code>/path</code>)
      // with no literal whitespace text node between them, so a "method\s+path" regex can never
      // match — filter for each independently instead of assuming a separator exists.
      // .first(): this only needs to confirm a saved row exists, not that it's unique. Without
      // it, a leftover duplicate row (same method/path) makes toBeVisible() throw a strict-mode
      // violation ("resolved to 2 elements") instead of a normal assertion result.
      const savedRuleRow = this.rulesDialog
        .locator('.rule-row')
        .filter({ hasText: rule.request.method })
        .filter({ hasText: new RegExp(escapeRegExp(rule.request.path), 'i') })
        .first();
      await expect(
        savedRuleRow,
        `Expected the saved rule path "${rule.request.path}" to be visible after save.`
      ).toBeVisible({ timeout: 30_000 });
    }
  }

  /**
   * Purpose: delete a rule only when it exists; silently return when it is not found.
   * Input: a string that should be visible in the target rule row.
   * Output: the rule is removed if present; no-op otherwise.
   */
  async deleteRuleIfExists(ruleIdentifier) {
    // A prior failed cleanup can leave more than one row with the same identifier (the free-plan
    // rule cap is reached one orphan at a time this way). Deleting only the first match here left
    // the rest permanently stuck, so keep deleting the first match until none remain.
    await this._assertDialogReady();
    const row = this.rulesDialog
      .locator('.rule-row')
      .filter({ hasText: new RegExp(escapeRegExp(ruleIdentifier), 'i') })
      .first();
    const exists = await row
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(() => true)
      .catch(() => false);

    if (!exists) {
      return;
    }

    while (await row.isVisible().catch(() => false)) {
      await this.deleteRule(ruleIdentifier);
    }
  }

  /**
   * Purpose: delete a rule by its unique identifier, usually the rule path or description.
   * Input: a string that should be visible in the target rule row.
   * Output: the rule is removed when Beeceptor exposes a delete control.
   */
  async deleteRule(ruleIdentifier) {
    this.logger.info(
      { endpointName: this.endpointName, ruleIdentifier },
      'Deleting HTTP Callout rule'
    );

    // Not assertOpen(): deleting must not wait on #createNew, which Beeceptor hides once the
    // free-plan rule cap is reached — see _assertDialogReady.
    await this._assertDialogReady();

    const escapedId = escapeRegExp(ruleIdentifier);

    const matchingRows = this.rulesDialog
      .locator('.rule-row')
      .filter({ hasText: new RegExp(escapedId, 'i') });
    const rowCountBeforeDelete = await matchingRows.count();
    const ruleRow = matchingRows.first();

    await expect(
      ruleRow,
      `Expected to find the rule row for "${ruleIdentifier}" before deleting it.`
    ).toBeVisible({ timeout: 30_000 });

    // Beeceptor renders both action layouts in the DOM at once and toggles which is visible
    // via CSS breakpoint (d-none/d-sm-flex vs d-block/d-sm-none): desktop-width viewports (what
    // this suite runs at) show inline icon buttons directly, no dropdown; only narrow viewports
    // collapse the actions into a "..." dropdown. The dropdown toggle exists in the DOM either
    // way, so a role/visibility-based lookup alone always "resolves" but then hangs waiting for
    // it to become visible on desktop. Prefer the inline delete icon; fall back to the dropdown.
    // Beeceptor confirms deletion with a native window.confirm() dialog, not a custom modal.
    // Playwright auto-dismisses native dialogs unless a handler is registered, which silently
    // cancels the deletion with no error — this was the actual cause of every "cleanup failed"
    // symptom and the orphaned duplicate rules piling up on the endpoint across runs.
    const acceptDeleteConfirm = (dialog) => dialog.accept().catch(() => undefined);
    this.page.once('dialog', acceptDeleteConfirm);

    try {
      // Bootstrap's tooltip plugin moves title -> data-bs-original-title (and adds aria-label)
      // the moment it initializes on this button, which happens as a side effect of Vue
      // re-rendering the row after a sibling row is deleted. Matching only [title=...] finds the
      // button before that swap but not after, which is why deleting a second duplicate row in
      // the same session silently stopped finding its delete button (confirmed via trace DOM
      // snapshots: same row id, title attribute replaced by aria-label after the prior deletion).
      const desktopDeleteButton = ruleRow
        .locator('button[title="Delete rule"]')
        .or(ruleRow.locator('button[aria-label="Delete rule"]'));
      if (await desktopDeleteButton.isVisible().catch(() => false)) {
        await desktopDeleteButton.click();
      } else {
        const toggleBtn = ruleRow.locator('button[data-bs-toggle="dropdown"]').last();
        await expect(
          toggleBtn,
          'Expected a dropdown toggle in the rule row action area.'
        ).toBeVisible({ timeout: 5_000 });
        await toggleBtn.click();

        // Beeceptor renders the open dropdown menu with class "show".
        const openMenu = this.page.locator('.dropdown-menu.show').last();
        const deleteItem = openMenu
          .getByRole('link', { name: /delete/i })
          .or(openMenu.getByText(/^delete$/i));

        await expect(
          deleteItem,
          'Expected a Delete option in the rule action dropdown.'
        ).toBeVisible({ timeout: 5_000 });
        await deleteItem.click();
      }
    } finally {
      this.page.off('dialog', acceptDeleteConfirm);
    }

    // Duplicate rows share identical text, so checking that the first text match becomes hidden
    // would still see a surviving duplicate and never resolve, even though the intended row was
    // removed. Assert the matching-row count dropped by exactly one instead — correct whether
    // one row or several duplicates exist.
    await expect(
      matchingRows,
      `Expected the rule row count for "${ruleIdentifier}" to decrease by one after deletion.`
    ).toHaveCount(rowCountBeforeDelete - 1, { timeout: 30_000 });
  }

  /**
   * Purpose: configure the request matching section using a config object.
   * Input: request matching configuration.
   * Output: the request match criteria are populated.
   */
  async _configureRequestMatching(request = {}) {
    const section = this._sectionByText(/when following condition is matched/i);

    const method = request.method || HTTP_METHODS.post;
    const condition = request.condition || 'Request path exactly matches';
    const path = request.path || '/http-callout';

    await this._selectCombobox(section, /method/i, method);
    await this._selectCombobox(section, /request condition/i, condition);
    await this._fillField(section, /match value\/expression/i, path);

    // The composer never echoes the typed path as separate text (it's only an <input> value),
    // so assert on the field's value directly rather than searching for it as page text.
    await expect(
      this._fieldByLabel(section, /match value\/expression/i, 'input, textarea'),
      `Expected the request path "${path}" to be set in the composer.`
    ).toHaveValue(path);
  }

  /**
   * Purpose: configure synchronous or asynchronous response behavior.
   * Input: behavior configuration with a mode and optional response fields.
   * Output: the response behavior section is populated.
   */
  async _configureSynchronousResponse(behavior = {}) {
    const mode = behavior.mode || 'synchronous';
    const section = this._sectionByText(/synchronous response configuration/i);

    await this._selectCombobox(
      section,
      /choose the response behavior for the original request/i,
      mode === 'asynchronous' ? BEHAVIOR_OPTIONS.asynchronous : BEHAVIOR_OPTIONS.synchronous
    );

    // Scoped to the section, not the page: the legacy hidden proxy editor (#collapseOne) renders
    // the identical description text alongside the active v2 accordion (#v2CollapseOne), so an
    // unscoped page-wide search hits a strict-mode violation between the two. Also scoped to
    // <span> specifically: the mode <select>'s own <option> text ("Return an immediate mock
    // response (asynchronous)") contains the same words as the description span, and
    // getByText matches option text too, so an unscoped-by-tag search hits a second strict-mode
    // violation between the option and the real description.
    await expect(
      section.locator('span').filter({
        hasText:
          mode === 'asynchronous' ? /immediate mock response/i : /wait for the target endpoint/i,
      }),
      'Expected the selected response behavior description to update after choosing the mode.'
    ).toBeVisible({ timeout: 15_000 });

    if (mode === 'asynchronous') {
      const statusCode = behavior.statusCode ?? 200;
      const responseBody =
        behavior.responseBody || '{\n  "message": "This is an instant response!"\n}';

      await this._fillField(section, /response delayed by/i, String(behavior.delaySeconds ?? 0));
      await this._fillField(section, /return http status as/i, String(statusCode));
      await this._fillOptionalTextarea(section, /response body/i, responseBody);

      if (Array.isArray(behavior.responseHeaders)) {
        for (const header of behavior.responseHeaders) {
          await this._addHeader(section, header.name, header.value, /response headers/i);
        }
      }
    }
  }

  /**
   * Purpose: configure the HTTP callout request section for the selected response mode.
   * Input: callout configuration and behavior mode.
   * Output: the callout request section is populated.
   */
  async _configureCallout(callout = {}, behaviorMode = 'synchronous') {
    const sectionTitle =
      behaviorMode === 'asynchronous'
        ? /asynchronous request configuration \(http callout\)/i
        : /synchronous request configuration \(http callout\)/i;
    const section = this._sectionByText(sectionTitle);

    const method = callout.method || HTTP_METHODS.post;
    const targetEndpoint = callout.targetEndpoint || 'https://httpbin.org/post';
    const payloadMode = callout.payloadMode || PAYLOAD_MODES.forwardOriginalPayload;
    const authenticationMethod = callout.authenticationMethod || 'None';
    const minDelay = callout.minTriggerDelay ?? 0;
    const maxDelay = callout.maxTriggerDelay ?? 0;

    await this._selectCombobox(section, /method/i, method);
    await this._fillField(section, /target endpoint/i, targetEndpoint);
    await this._selectCombobox(section, /configure payload/i, payloadMode);
    await this._selectCombobox(section, /authentication method/i, authenticationMethod);
    await this._fillField(section, /minimum trigger delay/i, String(minDelay));
    await this._fillField(section, /maximum trigger delay/i, String(maxDelay));

    if (payloadMode === PAYLOAD_MODES.buildCustomPayload) {
      const template = callout.payloadTemplate;
      if (!template) {
        throw new Error(
          "A payloadTemplate is required when payloadMode is set to \"Build a custom payload\". Use Beeceptor template helpers such as {{oReqBody 'name'}}, {{oReqBody 'amount'}}, {{oReqQueryParam 'id'}}, and {{oResBody 'transactionId'}}."
        );
      }

      await this._fillOptionalTextarea(section, /request body/i, template);
    }

    await expect(
      this._fieldByLabel(section, /target endpoint/i, 'input, textarea'),
      'Expected the target endpoint field to remain visible after configuring the callout.'
    ).toBeVisible();
  }

  /**
   * Purpose: populate the rule metadata section when Beeceptor exposes a description field.
   * Input: a description string.
   * Output: description is set if the field exists.
   */
  async _configureRuleMetadata(description) {
    if (!description) {
      return;
    }

    // The "Rule Description" <label> is an unassociated sibling of its <input> in the v2
    // editor (same pattern as the other fields), but the input keeps a placeholder="Description"
    // we can match on directly. Other hidden editor templates (CRUD, legacy proxy) reuse the
    // same placeholder text, so this must stay scoped to the active callout composer.
    const descriptionField = this.calloutEditor
      .getByPlaceholder(/^description$/i)
      .or(this.calloutEditor.getByRole('textbox', { name: /description/i }))
      .or(this.calloutEditor.getByLabel(/description/i));

    if (await descriptionField.isVisible().catch(() => false)) {
      await descriptionField.fill(description);
      await expect(
        descriptionField,
        'Expected the rule description field to contain the supplied text.'
      ).toHaveValue(description);
    }
  }

  /**
   * Purpose: assert the rule row is visible after saving.
   * Input: normalized rule configuration.
   * Output: saved rule row is verified.
   */
  async _assertRuleSaved(rule) {
    const identifiers = [rule.description, rule.request.path, rule.callout.targetEndpoint].filter(
      Boolean
    );

    for (const identifier of identifiers) {
      const locator = this.rulesDialog.getByText(new RegExp(escapeRegExp(identifier), 'i')).first();
      if (await locator.isVisible().catch(() => false)) {
        await expect(
          locator,
          `Expected the saved rule identifier "${identifier}" to be visible.`
        ).toBeVisible();
        return;
      }
    }

    throw new Error(
      `Could not verify that the callout rule was saved for endpoint "${this.endpointName}". Verify the current Beeceptor UI and the chosen rule identifiers.`
    );
  }

  /**
   * Purpose: normalize a rule configuration and fill safe defaults.
   * Input: partial configuration object.
   * Output: a complete configuration object.
   */
  _normalizeConfig(config = {}) {
    const request = config.request || {};
    const behavior = config.behavior || {};
    const callout = config.callout || {};

    const normalizedRequest = {
      method: request.method || HTTP_METHODS.post,
      condition: request.condition || 'Request path exactly matches',
      path: request.path || '/http-callout',
    };

    const normalizedBehavior = {
      mode: behavior.mode === 'asynchronous' ? 'asynchronous' : 'synchronous',
      delaySeconds: behavior.delaySeconds ?? 0,
      statusCode: behavior.statusCode ?? 200,
      responseBody: behavior.responseBody || '{\n  "message": "This is an instant response!"\n}',
      responseHeaders: behavior.responseHeaders || [],
    };

    const normalizedCallout = {
      method: callout.method || HTTP_METHODS.post,
      targetEndpoint: callout.targetEndpoint || 'https://httpbin.org/post',
      payloadMode: callout.payloadMode || PAYLOAD_MODES.forwardOriginalPayload,
      payloadTemplate: callout.payloadTemplate,
      authenticationMethod: callout.authenticationMethod || 'None',
      minTriggerDelay: callout.minTriggerDelay ?? 0,
      maxTriggerDelay: callout.maxTriggerDelay ?? 0,
    };

    return {
      request: normalizedRequest,
      behavior: normalizedBehavior,
      callout: normalizedCallout,
      description: config.description || `${normalizedRequest.method} ${normalizedRequest.path}`,
    };
  }

  /**
   * Purpose: locate a form control by its visible label text within a section.
   * Input: section locator, label matcher, and a CSS selector for candidate control tags.
   * Output: a locator resolving to the control, tried structurally first.
   *
   * Beeceptor's v2 callout editor renders `<label>Text</label>` as a plain sibling of its
   * control (no `for`/`id` association, no wrapping), so the accessible name computation
   * that getByRole/getByLabel depend on never resolves. We instead find the label by text
   * and take the first matching control inside its immediate parent container. The
   * role/label-based lookups are kept as a fallback in case Beeceptor's markup adds proper
   * label association later.
   */
  _fieldByLabel(section, label, tags) {
    const structural = section
      .locator('label')
      .filter({ hasText: label })
      .locator('xpath=..')
      .locator(tags)
      .first();

    return structural
      .or(section.getByRole('combobox', { name: label }))
      .or(section.getByRole('textbox', { name: label }))
      .or(section.getByLabel(label));
  }

  /**
   * Purpose: select a value from a combobox within a section.
   * Input: section locator, label matcher, and option value.
   * Output: the combobox selection is updated.
   */
  async _selectCombobox(section, label, option) {
    const field = this._fieldByLabel(section, label, 'select');
    await expect(field, `Expected a combobox for ${label} to be visible.`).toBeVisible({
      timeout: 15_000,
    });
    await field.selectOption({ label: option });
  }

  /**
   * Purpose: fill a text field within a section.
   * Input: section locator, field label matcher, and value.
   * Output: the field contains the supplied value.
   */
  async _fillField(section, label, value) {
    const field = this._fieldByLabel(section, label, 'input, textarea');
    await expect(field, `Expected a textbox for ${label} to be visible.`).toBeVisible({
      timeout: 15_000,
    });
    await field.fill(value);
  }

  /**
   * Purpose: fill a textarea when the field is available; ignore if the Beeceptor UI hides it for the selected mode.
   * Input: section locator, label matcher, and value.
   * Output: textarea is populated when present.
   */
  async _fillOptionalTextarea(section, label, value) {
    const labelText = String(label).toLowerCase().includes('request body')
      ? 'Request body'
      : 'Response body';
    const field = section
      .locator(
        `xpath=.//*[contains(normalize-space(.), "${labelText}") and not(.//*[contains(normalize-space(.), "${labelText}")])]/following::*[self::textarea or @role="textbox"][1]`
      )
      .or(
        section
          .locator('label')
          .filter({ hasText: label })
          .locator('xpath=..')
          .locator('textarea, input')
          .or(section.getByRole('textbox', { name: label }))
          .or(section.getByLabel(label))
      );
    await this._fillFirstVisibleOptionalField(field, value, label);
  }

  /**
   * Purpose: fill one visible optional editor from a candidate locator.
   * Input: candidate locator, value, label, and optional reverse ordering.
   * Output: true when a visible candidate was filled, false otherwise.
   */
  async _fillFirstVisibleOptionalField(field, value, label, { reverse = false } = {}) {
    const fieldCount = await field.count().catch(() => 0);
    for (let offset = 0; offset < fieldCount; offset += 1) {
      const index = reverse ? fieldCount - 1 - offset : offset;
      const candidate = field.nth(index);
      if (await candidate.isVisible().catch(() => false)) {
        await candidate.fill(value);
        if (value.includes('{{')) {
          const dynamicResponseCheckbox = candidate.locator(
            'xpath=following::*[@role="checkbox" or self::input[@type="checkbox"]][1]'
          );
          if (
            (await dynamicResponseCheckbox.isVisible().catch(() => false)) &&
            !(await dynamicResponseCheckbox.isChecked())
          ) {
            await dynamicResponseCheckbox.check();
          }
        }
        await expect
          .poll(
            async () =>
              (
                await candidate.inputValue().catch(() => candidate.textContent().catch(() => ''))
              ).trim(),
            {
              timeout: 5_000,
              message: `Expected the ${label} editor to contain the configured template.`,
            }
          )
          .toBe(value.trim());
        return true;
      }
    }

    return false;
  }

  /**
   * Purpose: add a header row when Beeceptor exposes an add-header control.
   * Input: section locator, header name, header value, and the section label matcher.
   * Output: the header is appended to the composer.
   */
  async _addHeader(section, name, value, sectionLabel) {
    const headerSection = this._sectionByText(sectionLabel);
    const nameInputs = headerSection.getByPlaceholder(/^header name$/i);
    const valueInputs = headerSection.getByPlaceholder(/^value$/i);

    // Beeceptor auto-populates a default "Content-Type" header row once dynamic mock
    // responses are enabled (see _fillFirstVisibleOptionalField). Reusing an already-blank
    // row here instead of unconditionally clicking "+ Add Header" avoids leaving a second,
    // permanently-empty row behind, which fails Beeceptor's "Header key must be
    // alphanumeric" validation on save and keeps the composer open indefinitely.
    const existingCount = await nameInputs.count().catch(() => 0);
    for (let i = 0; i < existingCount; i += 1) {
      const currentValue = await nameInputs
        .nth(i)
        .inputValue()
        .catch(() => '');
      if (!currentValue) {
        await nameInputs.nth(i).fill(name);
        await valueInputs.nth(i).fill(value);
        return;
      }
    }

    const addHeaderButton = section
      .getByRole('button', { name: /add header/i })
      .or(section.getByText(/add header/i));
    if (!(await addHeaderButton.isVisible().catch(() => false))) {
      return;
    }

    await addHeaderButton.click();

    const newIndex = (await nameInputs.count().catch(() => 0)) - 1;
    if (newIndex >= 0) {
      await nameInputs.nth(newIndex).fill(name);
      await valueInputs.nth(newIndex).fill(value);
    }
  }

  /**
   * Purpose: open a section by matching the visible section title text.
   * Input: section title matcher.
   * Output: a section locator ready for scoped interactions.
   */
  _sectionByText(titleMatcher) {
    // Prioritize semantic roles for section identification.
    return this.calloutEditor
      .getByRole('region', { name: titleMatcher })
      .or(this.calloutEditor.getByRole('group', { name: titleMatcher }))
      .or(
        // Fallback: scope to Bootstrap cards (div.card) within the active callout composer only —
        // other rule-editor templates in the DOM can carry matching card headers too.
        this.calloutEditor
          .locator('div.card, fieldset, section')
          .filter({ hasText: titleMatcher })
          .last()
      );
  }

  /**
   * Purpose: open the creation form by selecting the supported callout rule type.
   * Input: none.
   * Output: the callout composer is ready for configuration.
   */
  async _openCreateCalloutComposer() {
    // Beeceptor's own client occasionally renders a stale/broken editor template instead of the
    // v2 callout composer after "New Callout Rule" is clicked — confirmed by capturing an aria
    // snapshot of one such failure and finding literal unresolved Vue template syntax in it
    // (e.g. "{{crudEdit.match.path}}", "{{ op.label }}"), i.e. a genuine rendering glitch on
    // Beeceptor's side, not a locator/timing issue in this test. Retrying the click sequence
    // recovers it in practice, so retry a bounded number of times before giving up.
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      // Use the adjacent sibling of #createNew to target only the New Rule caret button,
      // not the per-rule action dropdowns which also have aria-label "Toggle Dropdown".
      const newRuleMenuButton = this.rulesDialog.locator('#createNew + button');
      await expect(
        newRuleMenuButton,
        'Expected the New Rule split-button dropdown to be visible before opening the callout rule menu.'
      ).toBeVisible({ timeout: 15_000 });
      await newRuleMenuButton.click();

      const calloutItem = this.rulesDialog
        .getByRole('menuitem', { name: /new callout rule/i })
        .or(this.rulesDialog.getByRole('link', { name: /new callout rule/i }))
        .or(this.rulesDialog.getByText('New Callout Rule'));

      await expect(
        calloutItem,
        'Expected the New Callout Rule menu item to be visible.'
      ).toBeVisible({ timeout: 15_000 });
      await calloutItem.click();

      // The Cancel button is only rendered inside the rule editor form, never in the rules list.
      // The section heading exists as a hidden template element inside rule list rows, making it
      // an unreliable open signal when accumulated rules are present.
      await expect(
        this.rulesDialog.getByRole('button', { name: /^cancel$/i }).first(),
        'Expected the rule editor form to open (Cancel button visible).'
      ).toBeVisible({ timeout: 30_000 });

      // The Cancel button can render slightly before Vue finishes mounting the composer body;
      // wait for the callout editor container itself before any field lookup runs inside it.
      const mounted = await this.calloutEditor
        .waitFor({ state: 'visible', timeout: 15_000 })
        .then(() => true)
        .catch(() => false);

      if (mounted) {
        return;
      }

      this.logger.warn(
        { endpointName: this.endpointName, attempt },
        'Beeceptor rendered an unexpected rule-editor template instead of the v2 callout composer; closing it and retrying'
      );

      // Close out of whatever broken form got rendered before trying again. Bound the attempts:
      // if the broken render also ignores Cancel clicks, looping on "count > 0" forever would
      // hang the whole test with no error — fall back to reloading the page instead.
      const cancelButtons = this.rulesDialog.getByRole('button', { name: /^cancel$/i });
      let cancelCount = await cancelButtons.count().catch(() => 0);
      let cancelAttempts = 0;
      while (cancelCount > 0 && cancelAttempts < 5) {
        await cancelButtons
          .first()
          .click()
          .catch(() => undefined);
        await this.page.waitForTimeout(300);
        cancelCount = await cancelButtons.count().catch(() => 0);
        cancelAttempts += 1;
      }

      if (cancelCount > 0) {
        this.logger.warn(
          { endpointName: this.endpointName },
          'Cancel button(s) did not clear the broken rule-editor template; reloading the page to recover'
        );
        const mockRulesControl = this.page
          .locator('[data-bs-target=".allRules"]')
          .filter({ hasText: /mock rules/i })
          .first()
          .or(this.page.getByRole('button', { name: /mock rules/i }));
        await this.page.reload();
        await mockRulesControl
          .waitFor({ state: 'visible', timeout: 30_000 })
          .catch(() => undefined);
        await mockRulesControl.click().catch(() => undefined);
        await this.assertOpen();
      }
    }

    throw new Error(
      `Beeceptor never rendered the v2 callout composer after ${maxAttempts} attempts to open "New Callout Rule" for endpoint "${this.endpointName}".`
    );
  }
}

module.exports = { MockRulePage };
