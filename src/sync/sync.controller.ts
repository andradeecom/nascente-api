import { Returns } from '../openapi.js';
import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiParam } from '@nestjs/swagger';
import { z } from 'zod';
import { parse } from '../common.js';
import {
  SessionGuard,
  Me,
  requirePro,
  type Principal,
} from '../auth/session.js';
import { collections, names, envelope, requiresPro } from './contracts.js';
import { SyncService } from './sync.service.js';

@Controller('v1/sync')
@UseGuards(SessionGuard)
export class SyncController {
  constructor(private service: SyncService) {}

  @Post(':collection')
  @Returns('sync', 201)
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
    @Me() user: Principal,
    @Param('collection') name: string,
    @Body() body: unknown,
  ) {
    const key = parse(names, name);
    const { changes, cursor } = parse(envelope, body);
    if (requiresPro(key)) requirePro(user);
    return this.service.sync(user.id, key, changes, cursor);
  }
}
