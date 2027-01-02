import { Controller, Get } from '@nestjs/common';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private health: HealthService) {}

  @Get('ready')
  ready() {
    return this.health.readiness();
  }

  @Get()
  getHealth() {
    return { status: 'ok' };
  }
}
