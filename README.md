# Beeceptor HTTP Callout Playwright Framework

A production-oriented Playwright automation framework for Beeceptor’s HTTP Callout workflow.

The project is intentionally lightweight and focused on the internship assignment:

- Login to Beeceptor using environment-driven credentials
- Create or reuse an endpoint
- Open Mock Rules
- Create synchronous and asynchronous HTTP Callout rules
- Verify forwarding and custom payload behavior
- Trigger the endpoint through `APIRequestContext`
- Verify request history when Beeceptor exposes it
- Clean up created rules after the run

## Architecture

The code follows a small Page Object Model so workflow logic stays out of the test file.

```mermaid
flowchart TD
  A[httpCallout.spec.js] --> B[LoginPage]
  A --> C[DashboardPage]
  A --> D[EndpointPage]
  A --> E[MockRulePage]
  A --> F[utils/helper.js]
  A --> G[config/env.js]
  C --> D
  D --> E
  E --> H[Create / Save / Delete Callout Rules]
  A --> I[APIRequestContext]
```

### Design choices

- **`LoginPage`** handles authentication only.
- **`DashboardPage`** handles endpoint creation or reuse.
- **`EndpointPage`** handles endpoint-level actions like opening Mock Rules and request history.
- **`MockRulePage`** handles the callout composer and rule lifecycle.
- **`config/env.js`** validates required environment variables up front.
- **`utils/helper.js`** keeps shared, reusable logic out of page objects.

## Folder structure

```text
beeceptor-playwright/
├── config/
│   └── env.js
├── fixtures/
│   └── testData.json
├── pages/
│   ├── DashboardPage.js
│   ├── EndpointPage.js
│   ├── LoginPage.js
│   └── MockRulePage.js
├── tests/
│   └── httpCallout.spec.js
├── utils/
│   ├── constants.js
│   ├── helper.js
│   └── logger.js
├── .env
├── .env.example
├── .gitignore
├── .prettierrc.json
├── eslint.config.js
├── playwright.config.js
└── README.md
```

## Installation

```bash
npm install
npx playwright install
```

## Setup

1. Copy `.env.example` to `.env` if needed.
2. Replace the placeholder values with real Beeceptor credentials.
3. Make sure the endpoint name is valid for Beeceptor naming rules.

### Environment variables

| Variable                  | Required | Purpose                                                |
| ------------------------- | -------- | ------------------------------------------------------ |
| `BEECEPTER_EMAIL`         | Yes      | Beeceptor login email                                  |
| `BEECEPTER_PASSWORD`      | Yes      | Beeceptor login password                               |
| `BEECEPTER_BASE_URL`      | Yes      | Beeceptor application URL                              |
| `BEECEPTER_ENDPOINT_NAME` | Yes      | Base endpoint name used for the test run               |
| `BEECEPTER_WEBHOOK_URL`   | Yes      | Callout target, defaults to `https://httpbin.org/post` |
| `BEECEPTER_TARGET_URL`    | Yes      | Reserved fallback callout target                       |
| `PW_HEADLESS`             | No       | Set to `false` to run headed                           |

## Execution

Run the full suite:

```bash
npm test
```

Run headed:

```bash
npm run test:headed
```

Show the HTML report:

```bash
npm run report
```

## What the test covers

The main test does the following:

1. Logs in to Beeceptor.
2. Creates or reuses an endpoint.
3. Opens Mock Rules.
4. Creates a synchronous HTTP Callout rule using **Forward original payload**.
5. Sends a POST request with `APIRequestContext`.
6. Verifies that Beeceptor waits for the `httpbin.org/post` response.
7. Creates an asynchronous HTTP Callout rule using **Build a custom payload**.
8. Uses Beeceptor template helpers such as:
   - `{{oReqBody 'name'}}`
   - `{{oReqBody 'amount'}}`
   - `{{oReqQueryParam 'id'}}`
   - `{{oResBody 'transactionId'}}`
9. Triggers the endpoint again and verifies the immediate mock response.
10. Verifies request history when Beeceptor exposes it for the current plan.
11. Cleans up the created rules.

## Reports and artifacts

Playwright writes artifacts to the following locations:

- HTML report: `reports/html`
- Trace files: `reports/test-artifacts`
- Screenshots on failure: `reports/test-artifacts`
- Video on failure: `reports/test-artifacts`

## Code quality

The repo includes:

- ESLint
- Prettier
- Husky pre-commit hook
- lint-staged
- GitHub Actions workflow

## Known limitations

- Beeceptor credentials are required for the login step.
- Request history verification is optional because it depends on the Beeceptor plan and endpoint state.
- The framework assumes the Beeceptor UI keeps the documented labels and roles for the features used in the assignment.

## Future improvements

- Add more cross-browser projects if the assignment scope grows
- Add richer response assertions for additional Beeceptor rule types
- Add saved authentication state if Beeceptor session handling changes
- Expand CI to upload artifacts on failure

## License

This repository is intended for the Beeceptor internship assignment and demo submission.
