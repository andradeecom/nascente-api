import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { captureAvatars, transferAvatars } from './avatars.mjs';

const origin = 'https://test.supabase.co';
const owner = crypto.randomUUID();
const url =
  origin + '/storage/v1/object/public/avatars/' + owner + '/avatar-123.jpg';
const avatar = { owner, url };
const photo = await sharp({
  create: { width: 8, height: 8, channels: 3, background: 'blue' },
})
  .jpeg()
  .toBuffer();
const load = async () => new Response(photo);

await test('rejects foreign owners and origins before downloading', async () => {
  for (const bad of [
    { owner: crypto.randomUUID(), url },
    { owner, url: url.replace('test.supabase.co', 'invalid.test') },
  ]) {
    await assert.rejects(
      captureAvatars([bad], origin, async () => assert.fail()),
      /ownership/,
    );
  }
});

await test('checks source bytes and reads the private object back before accepting it', async () => {
  const manifest = await captureAvatars([avatar], origin, load);
  let stored;
  const client = {
    async send({ input, constructor }) {
      assert.equal(input.Bucket, 'test');
      if (constructor.name === 'PutObjectCommand') {
        stored = input.Body;
        return {};
      }
      return { Body: [stored] };
    },
  };
  await transferAvatars(manifest, 'avatars', client, 'test', load);
  assert.deepEqual(stored, photo);
  await transferAvatars(manifest, 'verify', client, 'test');
  stored = Buffer.from('corrupt');
  await assert.rejects(
    transferAvatars(manifest, 'verify', client, 'test'),
    /checksum/,
  );
  await assert.rejects(
    transferAvatars(
      manifest,
      'avatars',
      client,
      'test',
      async () => new Response('changed'),
    ),
    /checksum/,
  );
});
