import { Controller, UseGuards, Body, Post, Get } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';
import { SessionGuard, Me, type Principal } from '../auth/session.js';
import { Returns } from '../openapi.js';
import { AiService } from './ai.service.js';
import { MeterService } from './meter.service.js';
import { plan, study } from './contracts.js';
import { parse } from '../common.js';

@Controller('v1/ai')
@UseGuards(SessionGuard)
export class AiController {
  constructor(
    private ai: AiService,
    private meter: MeterService,
  ) {}

  @Get('usage')
  @Returns('usage')
  usage(@Me() user: Principal) {
    return this.meter.usage(user);
  }

  @Post('generate')
  @Returns('generation', 201)
  @ApiBody({ schema: z.toJSONSchema(study) as never })
  generate(@Me() user: Principal, @Body() body: unknown) {
    return this.ai.generate(user, parse(study, body));
  }

  @Post('plans')
  @Returns('preview', 201)
  @ApiBody({ schema: z.toJSONSchema(plan) as never })
  create(@Me() user: Principal, @Body() body: unknown) {
    return this.ai.create(user, parse(plan, body));
  }
}
