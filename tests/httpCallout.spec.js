const { test, expect, request: playwrightRequest } = require('@playwright/test');
const { LoginPage } = require('../pages/LoginPage');
const { DashboardPage } = require('../pages/DashboardPage');
const {
  buildPublicEndpointUrl,
  postUntilRuleMatches,
  readJsonFixture,
} = require('../utils/helper');
const { createLogger } = require('../utils/logger');
const { getAuthCredentials, getEndpointName, getWebhookUrl } = require('../config/env');

const logger = createLogger('httpCallout.spec');
const fixture = readJsonFixture('testData.json');
const auth = getAuthCredentials();
const baseEndpointName = getEndpointName();

let apiContext;
let endpointName;
let pageUnderTest;
let endpointPage;
const createdRuleIdentifiers = [];

test.describe.serial('Beeceptor HTTP Callout workflow', () => {
  test.beforeAll(async () => {
    endpointName = baseEndpointName;
    apiContext = await playwrightRequest.newContext({
      baseURL: buildPublicEndpointUrl(endpointName),
      extraHTTPHeaders: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    });

    logger.info({ endpointName }, 'Initialized shared API request context');
  });

  test.beforeEach(async ({ page }, testInfo) => {
    pageUnderTest = page;

    pageUnderTest.on('console', (message) => {
      logger.info(
        { type: message.type(), text: message.text(), test: testInfo.title },
        'Browser console message'
      );
    });

    pageUnderTest.on('pageerror', (error) => {
      logger.error({ error: error.message, test: testInfo.title }, 'Browser page error');
    });

    const loginPage = new LoginPage(pageUnderTest);
    await loginPage.login(auth.email, auth.password);

    const dashboardPage = new DashboardPage(pageUnderTest);
    endpointPage = await dashboardPage.createOrReuseEndpoint(endpointName);
    await endpointPage.assertLoaded();

    // Remove stale rules from previous failed runs before the free-plan cap blocks new rule creation.
    try {
      const cleanupPage = await endpointPage.openMockRules();
      await cleanupPage.deleteRuleIfExists(fixture.rules.syncForward.description);
      await cleanupPage.deleteRuleIfExists(fixture.rules.asyncCustom.description);
      await pageUnderTest.keyboard.press('Escape').catch(() => undefined);
      await pageUnderTest
        .getByRole('dialog', { name: /mock rules/i })
        .waitFor({ state: 'hidden', timeout: 5_000 })
        .catch(() => undefined);
    } catch (error) {
      logger.warn(
        { endpointName, error: error.message },
        'Pre-test rule cleanup failed; proceeding'
      );
    }

    createdRuleIdentifiers.length = 0;
  });

  test.afterEach(async () => {
    if (endpointPage && createdRuleIdentifiers.length > 0) {
      try {
        const mockRulePage = await endpointPage.openMockRules();
        for (const identifier of [...createdRuleIdentifiers].reverse()) {
          await mockRulePage.deleteRule(identifier);
        }
      } catch (error) {
        logger.warn(
          { endpointName, error: error.message, createdRuleIdentifiers },
          'Unable to complete rule cleanup after the test run'
        );
      }
    }

    createdRuleIdentifiers.length = 0;
  });

  test.afterAll(async () => {
    if (apiContext) {
      await apiContext.dispose();
    }
  });

  test('creates sync and async HTTP callout rules, triggers them, verifies the responses, and cleans up', async () => {
    const syncRule = fixture.rules.syncForward;
    const asyncRule = fixture.rules.asyncCustom;
    const requestPayload = fixture.requestPayload;
    const queryId = requestPayload.id;
    const targetEndpoint = getWebhookUrl();

    const syncRuleConfig = {
      ...syncRule,
      callout: {
        ...syncRule.callout,
        targetEndpoint,
      },
    };

    const asyncRuleConfig = {
      ...asyncRule,
      callout: {
        ...asyncRule.callout,
        targetEndpoint,
      },
    };

    await test.step('create synchronous forward-payload rule', async () => {
      const mockRulePage = await endpointPage.openMockRules();
      await mockRulePage.createHttpCalloutRule(syncRuleConfig);
      createdRuleIdentifiers.push(syncRule.description);
      await endpointPage.assertLoaded();
    });

    await test.step('trigger synchronous rule and verify httpbin response', async () => {
      const response = await postUntilRuleMatches(
        apiContext,
        `${syncRule.request.path}?id=${encodeURIComponent(queryId)}`,
        { data: requestPayload }
      );

      expect(
        response.status(),
        'Expected the synchronous callout request to return HTTP 200.'
      ).toBe(200);

      const responseJson = await response.json();
      expect(responseJson, 'Expected the synchronous response body to be valid JSON.').toBeTruthy();
      expect(
        responseJson.url,
        'Expected Beeceptor to route the callout to httpbin.org/post.'
      ).toContain('/post');
      expect(
        responseJson.json,
        'Expected httpbin to echo the original request payload in the json field.'
      ).toMatchObject(requestPayload);
      expect(
        responseJson.headers,
        'Expected httpbin to return response headers in the payload.'
      ).toBeDefined();
    });

    await test.step('create asynchronous custom-payload rule', async () => {
      const mockRulePage = await endpointPage.openMockRules();
      await mockRulePage.createHttpCalloutRule(asyncRuleConfig);
      createdRuleIdentifiers.push(asyncRule.description);
      await endpointPage.assertLoaded();
    });

    await test.step('trigger asynchronous rule and verify immediate mock response', async () => {
      const response = await postUntilRuleMatches(
        apiContext,
        `${asyncRule.request.path}?id=${encodeURIComponent(queryId)}`,
        { data: requestPayload }
      );

      expect(
        response.status(),
        'Expected the asynchronous callout request to return HTTP 200.'
      ).toBe(200);

      const responseJson = await response.json();
      expect(
        responseJson,
        'Expected the asynchronous response body to be valid JSON.'
      ).toMatchObject({
        status: 'accepted',
        transactionId: requestPayload.id,
        queryId,
      });
    });

    await test.step('verify request history when the feature is available', async () => {
      const historyVerified = await endpointPage.verifyRequestHistoryIfAvailable(
        asyncRule.request.path
      );
      if (!historyVerified) {
        logger.info(
          { endpointName },
          'Request history is unavailable on this Beeceptor plan or endpoint, so the test skipped that verification.'
        );
      }
    });
  });
});
