export type ProjectErrorCode =
  /** Not a ZIP file, or a damaged ZIP structure. */
  | "invalid_archive"
  /** Valid ZIP feature that this format does not use (encryption, ZIP64, other compression). */
  | "unsupported_archive"
  /** Archive format or schema version newer than this build. */
  | "unsupported_version"
  /** Archive, entry, or entry count above the limits. */
  | "too_large"
  | "unsafe_path"
  | "duplicate_entry"
  | "unexpected_entry"
  | "missing_entry"
  /** Entry content does not match its recorded size, CRC or SHA-256. */
  | "corrupt_entry"
  /** Content is intact but is not a valid project. */
  | "invalid_project"
  /** The browser database failed (quota, private mode, blocked upgrade). */
  | "storage_failed";

export class ProjectError extends Error {
  override readonly name = "ProjectError";
  readonly code: ProjectErrorCode;
  /** Archive entry concerned, if any. */
  readonly entry: string | undefined;

  constructor(
    code: ProjectErrorCode,
    message: string,
    options: { entry?: string; cause?: unknown } = {},
  ) {
    super(
      options.entry === undefined ? message : `${options.entry}: ${message}`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.code = code;
    this.entry = options.entry;
  }
}
