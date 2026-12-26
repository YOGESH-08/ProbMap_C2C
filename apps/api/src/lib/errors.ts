export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (m: string, details?: unknown) => new AppError(400, "bad_request", m, details);
export const unauthorized = (m = "Sign in to continue") => new AppError(401, "unauthorized", m);
export const forbidden = (m = "You do not have access to this") => new AppError(403, "forbidden", m);
export const notFound = (m = "Not found") => new AppError(404, "not_found", m);
export const conflict = (m: string) => new AppError(409, "conflict", m);
