export function isUniqueConstraint(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String(err.code) : '';
  return code === 'SQLITE_CONSTRAINT';
}
