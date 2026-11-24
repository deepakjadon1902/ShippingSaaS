import eslint from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", ".integration-dist/**", "playwright-report/**", "test-results/**"] },
  { files: ["**/*.{ts,tsx}"], extends: [eslint.configs.recommended, ...tseslint.configs.recommended] },
  { files: ["src/**/*.tsx"], ...reactHooks.configs.flat.recommended },
);
