import { eq, lte } from 'drizzle-orm';
import { cleanup } from '../database/schema.js';
import {
  Injectable,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import sharp from 'sharp';
import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class StorageService {
  constructor(private database: DatabaseService) {}
  private client?: S3Client;

  private get s3() {
    const { R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } =
      process.env;
    if (
      !R2_ENDPOINT ||
      !R2_BUCKET ||
      !R2_ACCESS_KEY_ID ||
      !R2_SECRET_ACCESS_KEY
    )
      throw new ServiceUnavailableException('Storage unavailable');
    return (this.client ??= new S3Client({
      region: 'auto',
      endpoint: R2_ENDPOINT,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
    }));
  }

  async upload(user: string, bytes: Buffer) {
    let body: Buffer;
    try {
      const image = sharp(bytes, { limitInputPixels: 16000000 });
      const metadata = await image.metadata();
      if (
        !['jpeg', 'png', 'webp'].includes(metadata.format) ||
        (metadata.pages ?? 1) > 1
      )
        throw new Error();
      body = await image.rotate().resize(512, 512).webp().toBuffer();
    } catch {
      throw new BadRequestException('Invalid image');
    }
    const key = 'avatars/' + user + '/' + crypto.randomUUID() + '.webp';
    // A crash between an R2 write and the profile commit must leave a durable cleanup task.
    await this.database.db
      .insert(cleanup)
      .values({ key, createdAt: new Date(Date.now() + 3600000) });
    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: process.env.R2_BUCKET,
          Key: key,
          Body: body,
          ContentType: 'image/webp',
        }),
      );
    } catch {
      throw new ServiceUnavailableException('Storage unavailable');
    }
    return key;
  }

  async url(key: string | null) {
    if (!key) return null;
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }),
      { expiresIn: 3600 },
    );
  }

  async flush() {
    const rows = await this.database.db
      .select()
      .from(cleanup)
      .where(lte(cleanup.createdAt, new Date()))
      .orderBy(cleanup.createdAt)
      .limit(50);
    for (const { key } of rows) {
      try {
        await this.s3.send(
          new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }),
        );
        await this.database.db.delete(cleanup).where(eq(cleanup.key, key));
      } catch {
        console.warn('Avatar cleanup pending');
      }
    }
  }
}
