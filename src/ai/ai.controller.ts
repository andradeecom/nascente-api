import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, type Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { Returns } from '../common/api-response.js';
import { parse } from '../common/parse.js';
import {
  generation,
  planPreview,
  planRequest,
  study,
  usageSummary,
} from './ai.schemas.js';
import { AiService } from './ai.service.js';
import { MeterService } from './meter.service.js';

@Controller('v1/ai')
@UseGuards(SessionGuard)
export class AiController {
  constructor(
    private ai: AiService,
    private meter: MeterService,
  ) {}

  @Get('usage')
  @Returns(usageSummary)
  usage(@CurrentUser() user: Principal) {
    return this.meter.usage(user);
  }

  @Post('generate')
  @Returns(generation, 201)
  @ApiBody({ schema: z.toJSONSchema(study) as never })
  generate(@CurrentUser() user: Principal, @Body() body: unknown) {
    return this.ai.generate(user, parse(study, body));
  }

  @Post('plans')
  @Returns(planPreview, 201)
  @ApiBody({ schema: z.toJSONSchema(planRequest) as never })
  create(@CurrentUser() user: Principal, @Body() body: unknown) {
    return this.ai.create(user, parse(planRequest, body));
  }
}
