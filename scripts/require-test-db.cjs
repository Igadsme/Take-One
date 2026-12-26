// Explicit integration commands must never silently skip or connect to a non-test database.
const raw=process.env.TEST_DATABASE_URL;
try {
  const url=new URL(raw);
  if(!['postgres:','postgresql:'].includes(url.protocol)||!decodeURIComponent(url.pathname).endsWith('_test'))throw new Error();
} catch {
  console.error('Set TEST_DATABASE_URL to an isolated PostgreSQL database whose name ends in _test.');
  process.exit(1);
}
