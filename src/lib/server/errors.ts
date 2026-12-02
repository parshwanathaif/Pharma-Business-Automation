/** Errors whose message is safe and intended to be shown to the user. */
export class AppError extends Error {
  readonly expose = true;
}
