import { describe, expect, it } from 'bun:test';
import { getSocketUrl } from './config';

describe('getSocketUrl', () => {
  it('returns undefined for empty or relative API paths so Socket.IO uses default root namespace', () => {
    expect(getSocketUrl(undefined)).toBeUndefined();
    expect(getSocketUrl('')).toBeUndefined();
    expect(getSocketUrl('   ')).toBeUndefined();
    expect(getSocketUrl('/api')).toBeUndefined();
    expect(getSocketUrl('/api/')).toBeUndefined();
  });

  it('strips path from absolute API URLs and returns origin only', () => {
    expect(getSocketUrl('https://fwo.example.com/api')).toBe('https://fwo.example.com');
    expect(getSocketUrl('https://fwo.example.com/api/')).toBe('https://fwo.example.com');
    expect(getSocketUrl('https://api.example.com')).toBe('https://api.example.com');
    expect(getSocketUrl('https://api.example.com/')).toBe('https://api.example.com');
    expect(getSocketUrl('http://localhost:3000/api')).toBe('http://localhost:3000');
    expect(getSocketUrl('  https://fwo.example.com/api  ')).toBe('https://fwo.example.com');
  });

  it('returns undefined for malformed absolute URLs', () => {
    expect(getSocketUrl('https://[invalid')).toBeUndefined();
  });
});
