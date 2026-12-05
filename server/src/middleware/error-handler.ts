import type { ErrorRequestHandler } from 'express';

type RequestError = Error & { type?: string };

export const errorHandler: ErrorRequestHandler = (error: RequestError, _request, response, _next) => {
  if (response.headersSent) return;

  if (error?.type === 'entity.parse.failed') {
    response.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body must contain valid JSON.',
      },
    });
    return;
  }

  if (error?.type === 'entity.too.large') {
    response.status(413).json({
      error: {
        code: 'REQUEST_TOO_LARGE',
        message: 'Request body exceeds the allowed size.',
      },
    });
    return;
  }

  response.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    },
  });
};
