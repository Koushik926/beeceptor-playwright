const pino = require('pino');

/**
 * Create a structured logger for a specific component.
 * Purpose: provide timestamped, consistent log output across tests and page objects.
 * Input: component name used as the logger label.
 * Output: a configured pino logger instance.
 */
function createLogger(component = 'beeceptor') {
  return pino({
    name: component,
    level: process.env.LOG_LEVEL || 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    base: {
      pid: false,
    },
    formatters: {
      level(label) {
        return { level: label };
      },
    },
    messageKey: 'message',
  });
}

const logger = createLogger('beeceptor-playwright');

module.exports = {
  createLogger,
  logger,
};
