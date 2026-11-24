import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "src/generated/**"] },
  { files: ["**/*.ts"], extends: [eslint.configs.recommended, ...tseslint.configs.recommended] },
);
