import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { AiGenerationFailure } from '../ai/models.js';

@Catch()
export class ApiErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = response.getHeader('X-Request-Id');
    if (error instanceof HttpException) {
      if (error instanceof AiGenerationFailure)
        console.error(
          JSON.stringify({
            event: 'ai_generation_failed',
            requestId,
            ...error.diagnostic,
          }),
        );
      else if (error.message === 'INVALID_AI_PLAN')
        console.error(JSON.stringify({ event: 'ai_plan_invalid', requestId }));
      const payload = error.getResponse();
      response.status(error.getStatus()).json({
        statusCode: error.getStatus(),
        requestId,
        ...(typeof payload === 'string' ? { message: payload } : payload),
      });
      return;
    }
    const cause = error instanceof Error ? error.cause : null;
    if (cause instanceof Error && 'code' in cause) {
      const code = String(cause.code);
      if (
        code === '23505' ||
        ['21000', '23503', '23514', '22007', '22008', '22P02'].includes(code)
      ) {
        const statusCode = code === '23505' ? 409 : 400;
        response.status(statusCode).json({
          statusCode,
          message: 'Conflicting or invalid data',
          requestId,
        });
        return;
      }
    }
    console.error(
      JSON.stringify({
        requestId,
        error: error instanceof Error ? error.name : 'Unknown',
      }),
    );
    response
      .status(500)
      .json({ statusCode: 500, message: 'Internal server error', requestId });
  }
}
