export { type OutlineResult, expandGlyph, expandStroke } from "./expand.ts";
export {
  DEFAULT_FIT_TOLERANCE,
  type FitOptions,
  type FitResult,
  fitCenterline,
  fitCenterlineDetailed,
} from "./fit.ts";
export { type CenterlineHit, hitTestCenterline } from "./hit.ts";
export { centerlineToSvgPath, outlineToSvgPath } from "./svg.ts";
export { type OutlineDiagnosticCode, signedArea, validateOutline } from "./validate.ts";
