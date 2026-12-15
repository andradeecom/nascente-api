import { Returns } from '../openapi.js';
import { Post, Body, UseGuards, BadRequestException } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';
import { Me, type Principal, requirePro } from '../auth/session.js';
import { parse } from '../common.js';
import { save, validDays } from '../ai/contracts.js';
import { Controller, Get, Param, Req, ParseUUIDPipe } from '@nestjs/common';
import type { Request } from 'express';
import { SessionGuard } from '../auth/session.js';
import { PlansService } from './plans.service.js';

@Controller('v1/plans')
export class PlansController {
  constructor(
    private plans: PlansService,
    private guard: SessionGuard,
  ) {}

  @Get()
  @Returns('catalog')
  async list(@Req() req: Request) {
    const user = await this.guard.resolve(req);
    return this.plans.list(user?.id);
  }

  @Get(':id')
  @Returns('detail')
  async read(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const user = await this.guard.resolve(req);
    return this.plans.read(id, user?.id);
  }

  @Post()
  @Returns('detail', 201)
  @UseGuards(SessionGuard)
  @ApiBody({ schema: z.toJSONSchema(save) as never })
  async save(@Me() user: Principal, @Body() body: unknown) {
    requirePro(user);
    const input = parse(save, body);
    if (!validDays(input.days))
      throw new BadRequestException('Invalid readings');
    return this.plans.save(user.id, input);
  }
}
