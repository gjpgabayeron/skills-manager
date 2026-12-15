/**
 * Handler-level usage validation. Option-shape errors (unknown options,
 * missing values, bad choices) are reported by commander as CommanderError
 * and exit 2 from the entrypoint; UsageError covers validations only the
 * handler can perform (mutually exclusive flags, refused modes).
 */
export class UsageError extends Error {}
