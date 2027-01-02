import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  Redirect,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { language } from '../email/mail.js';
import { ResearchService } from './research.service.js';

const SITE_ORIGINS = ['https://nascente.app', 'https://www.nascente.app'];

@Controller('v1/research')
export class ResearchController {
  constructor(private research: ResearchService) {}

  // Mail scanners can follow the link. Only a POST records consent changes.
  @Get('unsubscribe')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Redirect()
  get(
    @Query('u') id: string,
    @Query('s') signature: string,
    @Headers('accept-language') locale?: string,
  ) {
    this.research.verifySignature(id, signature);
    const query = new URLSearchParams({ u: id, s: signature });
    return {
      url:
        'https://nascente.app/' +
        language(locale) +
        '/unsubscribe?' +
        query.toString(),
    };
  }

  @Post('unsubscribe')
  @HttpCode(200)
  async unsubscribe(
    @Query('u') id: string,
    @Query('s') signature: string,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.vary('Origin');
    // One-click mail clients can POST without a browser Origin.
    if (origin !== undefined) {
      if (!SITE_ORIGINS.includes(origin)) throw new ForbiddenException();
      response.setHeader('Access-Control-Allow-Origin', origin);
    }
    this.research.verifySignature(id, signature);
    return this.research.optOut(id);
  }
}
