import { apiFixture } from './api.fixture.js';
import { S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
describe('Accounts', () => {
  const { http, signup } = apiFixture();
  it('keeps the previous avatar available when the storage provider fails during replacement', async () => {
    const member = await signup();
    vi.spyOn(S3Client.prototype, 'send')
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('storage unavailable'));
    const avatar = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const upload = () =>
      http()
        .post('/v1/me/avatar')
        .set('Cookie', member.cookie)
        .attach('file', avatar, 'image.png');
    const first = await upload().expect(201);
    await upload().expect(503);
    const profile = await member.profile().expect(200);
    expect(new URL(profile.body.avatar_url).pathname).toBe(
      new URL(first.body.avatar_url).pathname,
    );
  });
  it('requires a recent login for deletion and leaves the older session usable for reading', async () => {
    const member = await signup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60000);
    await http().delete('/v1/me').set('Cookie', member.cookie).expect(403);
    expect((await member.profile().expect(200)).body.id).toBe(member.id);
  });
  it('persists profile changes across logins, isolates other users and revokes both sessions on deletion', async () => {
    const member = await signup();
    const other = await signup();
    await http()
      .patch('/v1/me')
      .set('Cookie', member.cookie)
      .send({ name: '  Ana  ', locale: 'pt' })
      .expect(200);
    await http()
      .patch('/v1/me')
      .set('Cookie', member.cookie)
      .send({ id: other.id, name: 'Altered' })
      .expect(400);
    const login = () =>
      http().post('/v1/auth/sign-in/email').send(member.credentials);
    const second = (await login().expect(200)).headers['set-cookie'];
    const read = () => http().get('/v1/me').set('Cookie', second);
    expect((await read().expect(200)).body).toMatchObject({
      name: 'Ana',
      locale: 'pt',
      tier: 'free',
      id: member.id,
    });
    await http().delete('/v1/me').set('Cookie', member.cookie).expect(200);
    await read().expect(401);
    await login().expect(401);
    expect((await other.profile().expect(200)).body).toMatchObject({
      name: 'Tester',
      id: other.id,
    });
  });
});
