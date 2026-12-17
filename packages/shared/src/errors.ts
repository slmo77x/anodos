export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'CF_API_UNAVAILABLE'
  | 'CF_HANDLE_NOT_FOUND'
  | 'CF_RATE_LIMITED'
  | 'OIDC_NOT_CONFIGURED'
  | 'OIDC_VERIFICATION_FAILED'
  | 'INVALID_STATE'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;
  public readonly expose: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    status: number = 400,
    details?: Record<string, unknown>,
    expose: boolean = true,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.expose = expose;
  }
}

export function sanitizeErrorResponse(err: unknown): {
  status: number;
  body: {
    error: {
      code: ErrorCode;
      message: string;
      details?: Record<string, unknown>;
    };
  };
} {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.expose ? err.message : 'An unexpected error occurred.',
          ...(err.expose && err.details ? { details: err.details } : {}),
        },
      },
    };
  }
  return {
    status: 500,
    body: {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred.',
      },
    },
  };
}
