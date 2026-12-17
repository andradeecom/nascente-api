import { createHash } from 'node:crypto';
import {
  S3Client,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { requireSafe } from './database.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function bounded(body) {
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    requireSafe(size <= 5 * 1024 * 1024, 'Avatar exceeds upload limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function download(url, load) {
  const response = await load(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  requireSafe(response.ok && response.body, 'Source avatar unavailable');
  return bounded(response.body);
}

export async function captureAvatars(items, origin, load = fetch) {
  const manifest = [];
  for (const { owner, url } of items) {
    const prefix = origin + '/storage/v1/object/public/avatars/' + owner + '/';
    requireSafe(
      /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(origin) &&
        url.startsWith(prefix) &&
        /^avatar-\d+\.jpg$/.test(url.slice(prefix.length)),
      'Invalid avatar origin or ownership',
    );
    const bytes = await download(url, load);
    const image = sharp(bytes, { limitInputPixels: 16000000 });
    requireSafe(
      (await image.metadata()).format === 'jpeg',
      'Unexpected avatar format',
    );
    await image.stats();
    const checksum = sha(bytes);
    manifest.push({
      owner,
      url,
      checksum,
      key: 'avatars/' + owner + '/' + checksum + '.jpg',
    });
  }
  return manifest;
}
function storage() {
  const {
    R2_ENDPOINT: endpoint,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  requireSafe(
    /^https:\/\/[a-f0-9]{32}(\.eu|\.fedramp)?\.r2\.cloudflarestorage\.com\/?$/.test(
      endpoint,
    ) &&
      accessKeyId &&
      secretAccessKey,
    'Check private R2 configuration',
  );
  return new S3Client({
    endpoint,
    region: 'auto',
    requestChecksumCalculation: 'WHEN_REQUIRED',
    credentials: { accessKeyId, secretAccessKey },
  });
}

export async function transferAvatars(
  manifest,
  mode,
  client = storage(),
  bucket = process.env.R2_BUCKET,
  load = fetch,
) {
  requireSafe(bucket, 'Missing R2 bucket');
  for (const { url, key, checksum } of manifest) {
    const object = { Bucket: bucket, Key: key };
    if (mode === 'avatars') {
      const bytes = await download(url, load);
      requireSafe(sha(bytes) === checksum, 'Source avatar checksum mismatch');
      await client.send(
        new PutObjectCommand({
          ...object,
          Body: bytes,
          ContentType: 'image/jpeg',
        }),
      );
    }
    const response = await client.send(new GetObjectCommand(object));
    requireSafe(
      sha(await bounded(response.Body)) === checksum,
      'R2 avatar checksum mismatch',
    );
  }
}

export async function checkStorage() {
  await storage().send(
    new HeadBucketCommand({ Bucket: process.env.R2_BUCKET }),
  );
}
