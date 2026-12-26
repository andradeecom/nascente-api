import { Returns } from '../openapi.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Delete,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { z } from 'zod';
import { BillingService } from '../subscriptions/billing.service.js';
import { AccountsService } from './accounts.service.js';
import { SessionGuard, Me, type Principal } from '../auth/session.js';

import { parse } from '../common.js';
const patch = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  locale: z.enum(['pt', 'es', 'en']).optional(),
});

@Controller('v1/me')
@UseGuards(SessionGuard)
export class AccountsController {
  constructor(
    private accounts: AccountsService,
    private billing: BillingService,
  ) {}
  @Get()
  @Returns('profile')
  async profile(@Me() user: Principal) {
    return this.accounts.profile(user.id);
  }
  @Patch()
  @Returns('profile')
  @ApiBody({ schema: z.toJSONSchema(patch) as never })
  async update(@Me() user: Principal, @Body() body: unknown) {
    return this.accounts.update(user.id, parse(patch, body));
  }
  @Get('subscription')
  @Returns('subscription')
  subscription(@Me() user: Principal) {
    return { tier: user.tier, pro_since: user.pro_since };
  }
  @Post('subscription/reconcile')
  @HttpCode(200)
  @Returns('subscription')
  reconcileSubscription(@Me() user: Principal) {
    return this.billing.refreshSubscription(user.id);
  }
  @Post('avatar')
  @Returns('avatar', 201)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  async upload(
    @Me() user: Principal,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.accounts.upload(user.id, file.buffer);
  }
  @Delete('avatar')
  @Returns('ok')
  remove(@Me() user: Principal) {
    return this.accounts.replace(user.id, null);
  }
  @Delete()
  @Returns('ok')
  delete(@Me() user: Principal) {
    if (Date.now() - user.created.getTime() > 15 * 60000)
      throw new ForbiddenException('RECENT_LOGIN_REQUIRED');
    return this.accounts.replace(user.id, null, true);
  }
}
