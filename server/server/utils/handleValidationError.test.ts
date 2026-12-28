import { describe, expect, it } from 'bun:test';
import { createClanSchema } from '@fwo/shared';
import { vValidator } from '@hono/valibot-validator';
import { Hono } from 'hono';
import { handleValidationError } from './handleValidationError';

describe('handleValidationError', () => {
  const app = new Hono().post(
    '/clan',
    vValidator('json', createClanSchema, handleValidationError),
    (c) => c.json(c.req.valid('json'), 200),
  );

  it('passes valid clan name', async () => {
    const res = await app.request('/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Альянс1' }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: 'Альянс1' });
  });

  it('returns 400 with message when name contains spaces or special characters', async () => {
    const res = await app.request('/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Мой клан' }),
    });

    expect(res.status).toBe(400);
    expect(await res.text()).toBe('Не должно содержать спецсимволов');
  });

  it('returns 400 with message when name is too short', async () => {
    const res = await app.request('/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ab' }),
    });

    expect(res.status).toBe(400);
    expect(await res.text()).toBe('Не менее 3 символов');
  });

  it('returns 400 with message when name is too long', async () => {
    const res = await app.request('/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A'.repeat(17) }),
    });

    expect(res.status).toBe(400);
    expect(await res.text()).toBe('Не более 16 символов');
  });

  it('returns 400 with non-empty message when name is empty', async () => {
    const res = await app.request('/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '' }),
    });

    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body.length).toBeGreaterThan(0);
    expect(body).toContain('Не менее 3 символов');
  });
});
