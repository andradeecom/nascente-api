import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { profiles } from '../database/schema.js';

@Injectable()
export class HealthService {
  constructor(private database: DatabaseService) {}

  async readiness() {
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
}
