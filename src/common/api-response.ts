import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';

export function Returns(schema: z.ZodType, status = 200) {
  return ApiResponse({
    status,
    schema: z.toJSONSchema(schema, { target: 'openapi-3.0' }) as never,
  });
}
