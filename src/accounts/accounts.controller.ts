import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, type Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { BillingService } from '../billing/billing.service.js';
import { Returns } from '../common/api-response.js';
import { parse } from '../common/parse.js';
import {
  avatar,
  ok,
  profile,
  profilePatch,
  subscription,
} from './accounts.schemas.js';
import { AccountsService } from './accounts.service.js';

@Controller('v1/me')
@UseGuards(SessionGuard)
export class AccountsController {
  constructor(
    private accounts: AccountsService,
    private billing: BillingService,
  ) {}

  @Get()
  @Returns(profile)
  profile(@CurrentUser() user: Principal) {
    return this.accounts.profile(user.id);
  }

  @Patch()
  @Returns(profile)
  @ApiBody({ schema: z.toJSONSchema(profilePatch) as never })
  async update(@CurrentUser() user: Principal, @Body() body: unknown) {
    return this.accounts.update(user.id, parse(profilePatch, body));
  }

  @Get('subscription')
  @Returns(subscription)
  subscription(@CurrentUser() user: Principal) {
    return { tier: user.tier, pro_since: user.pro_since };
  }

  @Post('subscription/reconcile')
  @HttpCode(200)
  @Returns(subscription)
  reconcileSubscription(@CurrentUser() user: Principal) {
    return this.billing.refreshSubscription(user.id);
  }

  @Post('avatar')
  @Returns(avatar, 201)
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
    @CurrentUser() user: Principal,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.accounts.uploadAvatar(user.id, file.buffer);
  }

  @Delete('avatar')
  @Returns(ok)
  remove(@CurrentUser() user: Principal) {
    return this.accounts.removeAvatar(user.id);
  }

  @Delete()
  @Returns(ok)
  delete(@CurrentUser() user: Principal) {
    return this.accounts.deleteAccount(user);
  }
}
