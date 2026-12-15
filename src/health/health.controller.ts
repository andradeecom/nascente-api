import { profiles } from '../database/schema.js';
import { DatabaseService } from '../database/database.service.js';
import { ServiceUnavailableException } from '@nestjs/common';
import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  constructor(private database: DatabaseService) {}
  @Get('ready') async ready() {
    try {
      await this.database.db
        .select({ id: profiles.id })
        .from(profiles)
        .limit(1);
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException();
    }
  }
  @Get()
  getHealth() {
    return { status: 'ok' };
  }
}
