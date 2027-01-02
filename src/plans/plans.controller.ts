import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, requirePro, type Principal } from '../auth/principal.js';
import { OptionalSessionGuard, SessionGuard } from '../auth/session.guard.js';
import { Returns } from '../common/api-response.js';
import { parse } from '../common/parse.js';
import { catalog, detail, save } from './plans.schemas.js';
import { PlansService } from './plans.service.js';

@Controller('v1/plans')
export class PlansController {
  constructor(private plans: PlansService) {}

  @Get()
  @Returns(catalog)
  @UseGuards(OptionalSessionGuard)
  list(@CurrentUser() user: Principal | null) {
    return this.plans.list(user?.id);
  }

  @Get(':id')
  @Returns(detail)
  @UseGuards(OptionalSessionGuard)
  read(
    @CurrentUser() user: Principal | null,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.plans.read(id, user?.id);
  }

  @Post()
  @Returns(detail, 201)
  @UseGuards(SessionGuard)
  @ApiBody({ schema: z.toJSONSchema(save) as never })
  async save(@CurrentUser() user: Principal, @Body() body: unknown) {
    requirePro(user);
    return this.plans.save(user.id, parse(save, body));
  }
}
