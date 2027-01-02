import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiParam } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, requirePro, type Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { Returns } from '../common/api-response.js';
import { parse } from '../common/parse.js';
import {
  collections,
  envelope,
  names,
  requiresPro,
  syncResult,
} from './sync.schemas.js';
import { SyncService } from './sync.service.js';

@Controller('v1/sync')
@UseGuards(SessionGuard)
export class SyncController {
  constructor(private service: SyncService) {}

  @Post(':collection')
  @Returns(syncResult, 201)
  @ApiParam({ name: 'collection', enum: names.options })
  @ApiBody({
    schema: z.toJSONSchema(
      envelope.extend({
        changes: z
          .array(z.union(Object.values(collections).map((c) => c.schema)))
          .max(500)
          .optional(),
      }),
    ) as never,
  })
  async sync(
    @CurrentUser() user: Principal,
    @Param('collection') name: string,
    @Body() body: unknown,
  ) {
    const key = parse(names, name);
    const { changes, cursor } = parse(envelope, body);
    if (requiresPro(key)) requirePro(user);
    return this.service.sync(user.id, key, changes, cursor);
  }
}
