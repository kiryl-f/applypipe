import winston from 'winston';

const testing = process.env.NODE_ENV === 'test' || process.argv.includes('--test');

const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.printf(
    ({ timestamp, level, message, ...meta }) =>
      `[${timestamp}] ${level}: ${message} ${Object.keys(meta).length ? JSON.stringify(meta) : ''}`
  )
);

const consoleTransport = new winston.transports.Console({ format: consoleFormat });
if (testing) consoleTransport.level = 'warn';

export const logger = winston.createLogger({
  level: testing ? 'warn' : process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'applypipe' },
  transports: testing
    ? [consoleTransport]
    : [
        consoleTransport,
        new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
        new winston.transports.File({ filename: 'logs/combined.log' }),
      ],
});
