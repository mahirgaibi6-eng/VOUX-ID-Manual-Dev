import type { RequestHandler } from 'express';

export const validateJsonObject: RequestHandler = (request, response, next) => {
  if (request.body === undefined) {
    next();
    return;
  }

  if (request.body === null || typeof request.body !== 'object' || Array.isArray(request.body)) {
    response.status(400).json({
      error: {
        code: 'INVALID_REQUEST_BODY',
        message: 'JSON request bodies must be objects.',
      },
    });
    return;
  }

  next();
};
