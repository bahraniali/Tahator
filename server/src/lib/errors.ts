/**
 * Error types that the HTTP layer turns into plain-language answers for the person on the screen.
 *
 * Rules: every message is Persian and says what to do; a field name points the error at one form field.
 * Never: carries stack traces, SQL or internal ids to the user.
 */

/** A rule of the business was broken; shown on the named field (HTTP 422). */
export class DomainError extends Error {
  constructor(message: string, readonly field = 'form') {
    super(message);
  }
}

/** The row does not exist for this actor; also used for rows of another organisation or party (HTTP 404). */
export class NotFound extends Error {
  constructor(message = 'پیدا نشد.') {
    super(message);
  }
}

/** The actor is known but lacks the permission (HTTP 403). */
export class Forbidden extends Error {
  constructor(message = 'اجازه این کار را ندارید. مدیر سامانه می‌تواند این اجازه را بدهد.') {
    super(message);
  }
}

/** Not signed in (HTTP 401). */
export class Unauthenticated extends Error {
  constructor(message = 'لطفاً وارد شوید.') {
    super(message);
  }
}

/** Throws a DomainError when the condition is false. */
export function ensure(cond: unknown, message: string, field = 'form'): asserts cond {
  if (!cond) throw new DomainError(message, field);
}
