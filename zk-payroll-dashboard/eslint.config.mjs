import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import a11y from "eslint-plugin-jsx-a11y";

export default defineConfig([
  ...nextVitals,
  {
    rules: {
      ...a11y.configs.recommended.rules,
      "jsx-a11y/anchor-is-valid": "warn",
    },
  },
]);
