const WORKING_DATABASE = "election_command_dev";
const SECURITY_REGRESSION_DATABASE = "election_command_security_regression";

export function databaseName(connection = process.env.DATABASE_URL || "") {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, "").split("/")[0] || "");
  } catch {
    return "";
  }
}

export function assertNotWorkingDatabase() {
  const name = databaseName();
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required and must point at an isolated test database.");
  }
  if (!name || name === WORKING_DATABASE || name.includes(WORKING_DATABASE)) {
    throw new Error(`Refusing to run. Database is "${name || "unset"}". Working database ${WORKING_DATABASE} is not allowed.`);
  }
  return name;
}

export function assertIsolatedDatabase() {
  const name = assertNotWorkingDatabase();
  if (name !== SECURITY_REGRESSION_DATABASE) {
    throw new Error(
      `Refusing to run. Database is "${name || "unset"}". These tests require ${SECURITY_REGRESSION_DATABASE}.`,
    );
  }
  return name;
}

export function apiPort(base = process.env.API_BASE || "") {
  try {
    return new URL(base).port;
  } catch {
    return "";
  }
}

export function assertIsolatedApiBase(base = process.env.API_BASE || "") {
  const port = apiPort(base);
  if (!base || port === "3000" || port === "") {
    throw new Error("Refusing to run. API_BASE must be an isolated local API and cannot use port 3000.");
  }
  return base.replace(/\/$/, "");
}

export function isolatedApiBase() {
  assertIsolatedDatabase();
  return assertIsolatedApiBase();
}

export function isolatedSpawnEnv(port: string, extra: NodeJS.ProcessEnv = {}) {
  assertNotWorkingDatabase();
  if (!port || port === "3000") {
    throw new Error("Refusing to spawn a test API on port 3000.");
  }
  return {
    ...process.env,
    PORT: port,
    DATABASE_URL: process.env.DATABASE_URL,
    RESEND_API_KEY: "",
    RESEND_TEST_TO: "",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: process.env.SMTP_PORT || process.env.MOCK_SMTP_PORT || "2525",
    SMTP_SECURE: "false",
    SMTP_USER: "",
    SMTP_PASS: "",
    STORAGE_LOCAL_DIR: process.env.STORAGE_LOCAL_DIR || `/tmp/ec-isolated-evidence-${port}`,
    ...extra,
  };
}
