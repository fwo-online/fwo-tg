import { describe, expect, it } from 'bun:test';
import {
  getHashPath,
  isLayoutBypassRoute,
  resolveLayoutFailure,
  resolveStartHash,
} from './navigation';

describe('resolveStartHash', () => {
  it('opens the help screen for the help start param', () => {
    expect(resolveStartHash('help')).toBe('#/help');
  });

  it('opens the hub for other or missing start params', () => {
    expect(resolveStartHash(undefined)).toBe('#/');
    expect(resolveStartHash('')).toBe('#/');
    expect(resolveStartHash('debug')).toBe('#/');
    expect(resolveStartHash('HELP')).toBe('#/');
  });
});

describe('getHashPath', () => {
  it('strips the query string from a hash route', () => {
    expect(getHashPath('#/help')).toBe('#/help');
    expect(getHashPath('#/help?from=bot')).toBe('#/help');
    expect(getHashPath('#/game/1?round=2')).toBe('#/game/1');
    expect(getHashPath('')).toBe('');
  });
});

describe('isLayoutBypassRoute', () => {
  it('only bypasses loading for the error and connection-error screens', () => {
    expect(isLayoutBypassRoute('#/error')).toBe(true);
    expect(isLayoutBypassRoute('#/connection-error')).toBe(true);
    expect(isLayoutBypassRoute('#/help')).toBe(false);
    expect(isLayoutBypassRoute('#/')).toBe(false);
  });
});

describe('resolveLayoutFailure', () => {
  it('keeps help available without a session', () => {
    expect(resolveLayoutFailure('#/help', 404)).toBe('guest');
    expect(resolveLayoutFailure('#/help', 500)).toBe('guest');
    expect(resolveLayoutFailure('#/help', undefined)).toBe('guest');
  });

  it('keeps the create screen available on 404 and redirects other screens there', () => {
    expect(resolveLayoutFailure('#/create', 404)).toBe('guest');
    expect(resolveLayoutFailure('#/game/1', 404)).toBe('#/create');
  });

  it('redirects unknown failures to the error screen', () => {
    expect(resolveLayoutFailure('#/game/1', 500)).toBe('#/error');
    expect(resolveLayoutFailure('#/create', 500)).toBe('#/error');
    expect(resolveLayoutFailure('#/game/1', undefined)).toBe('#/error');
  });
});
