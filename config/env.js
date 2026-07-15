const path = require('node:path');
const dotenv = require('dotenv');
const { z } = require('zod');

const envPath = path.resolve(__dirname, '..', '.env');
dotenv.config({ path: envPath });

const envSchema = z.object({
  BEECEPTER_EMAIL: z.string().email('BEECEPTER_EMAIL must be a valid email address'),
  BEECEPTER_PASSWORD: z.string().min(1, 'BEECEPTER_PASSWORD is required'),
  BEECEPTER_BASE_URL: z
    .string()
    .url('BEECEPTER_BASE_URL must be a valid URL')
    .default('https://app.beeceptor.com'),
  BEECEPTER_ENDPOINT_NAME: z
    .string()
    .min(5, 'BEECEPTER_ENDPOINT_NAME must be at least 5 characters'),
  BEECEPTER_WEBHOOK_URL: z.string().url('BEECEPTER_WEBHOOK_URL must be a valid URL'),
  BEECEPTER_TARGET_URL: z
    .string()
    .url('BEECEPTER_TARGET_URL must be a valid URL')
    .default('https://httpbin.org/post'),
  PW_HEADLESS: z.enum(['true', 'false']).default('true'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `- ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');

  throw new Error(`Environment validation failed:\n${issues}`);
}

function assertNotPlaceholder(key, value, placeholders) {
  if (placeholders.includes(value)) {
    throw new Error(
      `Environment validation failed:\n- ${key}: placeholder value "${value}" must be replaced with a real Beeceptor value before running the suite.`
    );
  }
}

const env = parsed.data;

assertNotPlaceholder('BEECEPTER_EMAIL', env.BEECEPTER_EMAIL, ['you@example.com']);
assertNotPlaceholder('BEECEPTER_PASSWORD', env.BEECEPTER_PASSWORD, ['replace-me']);
assertNotPlaceholder('BEECEPTER_ENDPOINT_NAME', env.BEECEPTER_ENDPOINT_NAME, [
  'beeceptor-playwright-demo',
]);

module.exports = {
  env,
  isHeadless: env.PW_HEADLESS !== 'false',
  getBeeceptorBaseUrl() {
    return env.BEECEPTER_BASE_URL;
  },
  getAuthCredentials() {
    return {
      email: env.BEECEPTER_EMAIL,
      password: env.BEECEPTER_PASSWORD,
    };
  },
  getEndpointName() {
    return env.BEECEPTER_ENDPOINT_NAME;
  },
  getWebhookUrl() {
    return env.BEECEPTER_WEBHOOK_URL;
  },
  getTargetUrl() {
    return env.BEECEPTER_TARGET_URL;
  },
};
