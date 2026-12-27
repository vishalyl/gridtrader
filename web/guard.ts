import type { Plugin } from "vite";

const FIXTURES = /[\\/]dev-fixtures([\\/]|$)/;

/** The production build fails as soon as anything in the bundle comes from dev-fixtures/. */
export function noFixtures(): Plugin {
  return {
    name: "no-dev-fixtures-in-production",
    apply: "build",
    enforce: "pre",
    async resolveId(source, importer, options) {
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (FIXTURES.test(found?.id ?? source)) {
        this.error(`Production build imports test data: "${source}" from ${importer ?? "the entry"}`);
      }
      return null;
    },
  };
}
