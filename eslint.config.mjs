import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

export default defineConfig([
  globalIgnores(["**/dist/**"]),
  ...tseslint.configs.recommended,
  {
    files: ["portal/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": hooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "no-restricted-imports": ["error", { patterns: [{
        regex: "^ontology-evaluation-server(?:$|/(?!shared/))|(?:^|/)server/src/",
        message: "Portal runtime code may only use the server package's shared browser contracts.",
      }] }],
    },
  },
  { rules: { "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }] } },
]);
