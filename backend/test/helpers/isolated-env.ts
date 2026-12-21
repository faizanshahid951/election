const ISOLATED_DATABASE = "election_command_security_regression";
const WORKING_DATABASE = "election_command_dev";

export function databaseName(connection = process.env.DATABASE_URL || "") {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, "").split("/")[0] || "");
  } catch {
    return "";
  }
}

export function assertIsolatedDatabase() {
  const name = databaseName();
  if (name !== ISOLATED_DATABASE || name === WORKING_DATABASE || name.includes(WORKING_DATABASE)) {
    throw new Error(
      `Refusing to run. Database is "${name || "unset"}". These tests require ${ISOLATED_DATABASE}.`,
    );
  }
  return name;
}

export function isolatedApiBase() {
  assertIsolatedDatabase();
  const base = process.env.API_BASE || "";
  let port = "";
  try {
    port = new URL(base).port;
  } catch {
    port = "";
  }
  if (!base || port === "3000" || port === "") {
    throw new Error("Refusing to run. API_BASE must be an isolated local API and cannot use port 3000.");
  }
  return base.replace(/\/$/, "");
}
