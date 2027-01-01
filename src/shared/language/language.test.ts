import assert from "node:assert/strict";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  applyDocumentLanguage,
  applyLanguage,
  isEnglishOnlyAuthPath,
  isLanguage,
  languageForPath,
  readStoredLanguage,
  saveLanguage,
} from "./language.ts";

const store = new Map<string, string>();
const documentElement = { lang: "en", dir: "ltr" };

Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
  },
});

Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: { documentElement },
});

assert.equal(isLanguage("EN"), true);
assert.equal(isLanguage("UR"), true);
assert.equal(isLanguage("en"), false);
assert.equal(isLanguage("ur"), false);
assert.equal(isLanguage("fr"), false);
assert.equal(isLanguage(""), false);
assert.equal(isLanguage(null), false);

store.clear();
assert.equal(readStoredLanguage(), DEFAULT_LANGUAGE);

store.set(LANGUAGE_STORAGE_KEY, "UR");
assert.equal(readStoredLanguage(), "UR");

store.set(LANGUAGE_STORAGE_KEY, "EN");
assert.equal(readStoredLanguage(), "EN");

for (const invalid of ["en", "ur", "fr", "EN ", " UR", "", "english"]) {
  store.set(LANGUAGE_STORAGE_KEY, invalid);
  assert.equal(readStoredLanguage(), "EN");
}

store.clear();
assert.equal(saveLanguage("UR"), "UR");
assert.equal(store.get(LANGUAGE_STORAGE_KEY), "UR");
assert.equal(documentElement.lang, "ur");
assert.equal(documentElement.dir, "rtl");

assert.equal(saveLanguage("EN"), "EN");
assert.equal(documentElement.lang, "en");
assert.equal(documentElement.dir, "ltr");

Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: { location: { pathname: "/login" } },
});
assert.equal(saveLanguage("UR"), "UR");
assert.equal(store.get(LANGUAGE_STORAGE_KEY), "UR");
assert.equal(documentElement.lang, "en");
assert.equal(documentElement.dir, "ltr");

applyLanguage("UR");
assert.equal(documentElement.lang, "ur");
assert.equal(documentElement.dir, "rtl");

assert.equal(isEnglishOnlyAuthPath("/login"), true);
assert.equal(isEnglishOnlyAuthPath("/forgot-password"), true);
assert.equal(isEnglishOnlyAuthPath("/party-admin/dashboard"), false);
assert.equal(languageForPath("UR", "/login"), "EN");
assert.equal(languageForPath("UR", "/party-admin/dashboard"), "UR");
assert.equal(languageForPath("EN", "/candidate/stations"), "EN");

store.set(LANGUAGE_STORAGE_KEY, "UR");
applyDocumentLanguage("UR", "/login");
assert.equal(store.get(LANGUAGE_STORAGE_KEY), "UR");
assert.equal(documentElement.lang, "en");
assert.equal(documentElement.dir, "ltr");

applyDocumentLanguage(readStoredLanguage(), "/party-admin/dashboard");
assert.equal(store.get(LANGUAGE_STORAGE_KEY), "UR");
assert.equal(documentElement.lang, "ur");
assert.equal(documentElement.dir, "rtl");

console.log("language preference checks passed");
