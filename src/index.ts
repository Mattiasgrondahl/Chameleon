export * from "./types.js";
export { compareImages, loadImage, toPng } from "./compare.js";
export type { RawImage } from "./compare.js";
export { analyzeElements, parseCssColor } from "./analyze.js";
export {
  capturePage,
  captureScreenshot,
  assertSupportedUrl,
  launchBrowser,
  closeSharedBrowser,
  InputError,
  WAIT_UNTIL_VALUES,
  NETWORK_IDLE_CAP_MS,
} from "./capture.js";
export type { CaptureOptions, CaptureResult, BrowserChoice, WaitUntil } from "./capture.js";
export { runInspection, normaliseUrl, pageKey } from "./inspect.js";
export type { InspectOptions, InspectOutcome } from "./inspect.js";
export { evaluate, recordFor, updateHistory } from "./history.js";
export type { IterationRecord, LoopOptions, Progress, ProgressStatus } from "./history.js";
export { writeReport, buildJson, buildHtml, summarize, ensureOutDir } from "./report.js";
export type { ReportMeta, ReportPaths } from "./report.js";
