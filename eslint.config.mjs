import parser from "@typescript-eslint/parser";
import hooks from "eslint-plugin-react-hooks";

export default [
  { ignores: ["**/verify_mpsdk/**"] },
  {
    files: ["apps/*/{src,test}/**/*.{ts,tsx}", "packages/*/{src,test}/**/*.ts"],
    languageOptions: { parser },
    rules: {
      "no-async-promise-executor": "error",
      "no-dupe-else-if": "error",
      "no-duplicate-case": "error",
      "no-fallthrough": "error",
      "no-unsafe-finally": "error",
    },
  },
  {
    files: ["apps/miniprogram/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": hooks },
    rules: { "react-hooks/rules-of-hooks": "error" },
  },
];
