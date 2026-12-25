import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * Dependency direction from docs/architecture/contracts.md: each workspace may
 * import only the @harf packages listed here. Nothing imports from apps/.
 */
const allowedImports = {
  "packages/domain": [],
  "packages/geometry": ["domain"],
  "packages/project": ["domain"],
  "packages/editor": ["domain", "geometry"],
  "apps/studio-web": ["domain", "geometry", "editor", "project"],
};

const boundaries = Object.entries(allowedImports).map(([dir, allowed]) => ({
  files: [`${dir}/**/*.{ts,tsx,js,jsx}`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            // Only listed packages, and only through their public entry point.
            regex: allowed.length ? `^@harf/(?!(?:${allowed.join("|")})$)` : "^@harf/",
            message: `${dir} may import only: ${allowed.map((a) => `@harf/${a}`).join(", ") || "no @harf package"} (docs/architecture/contracts.md).`,
          },
          {
            regex:
              "^(?:\\.\\./)+(?:(?:apps|packages|engines)/|(?:domain|geometry|project|editor|studio-web)/(?:src|test)/)",
            message: "Import other workspaces by package name, not by relative path.",
          },
        ],
      },
    ],
  },
}));

export default tseslint.config(
  {
    ignores: [
      "**/dist/",
      "**/build/",
      "**/node_modules/",
      "**/.venv/",
      ".sources/",
      "playwright-report/",
      "test-results/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // TypeScript already reports undefined names, with knowledge of each environment.
    files: ["**/*.{ts,tsx}"],
    rules: { "no-undef": "off" },
  },
  {
    files: ["apps/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["**/test/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ExpressionStatement > CallExpression[callee.object.name='fc'][callee.property.name='assert']",
          message: "fc.assert always returns a promise in fast-check 5: await or return it.",
        },
      ],
    },
  },
  ...boundaries,
);
