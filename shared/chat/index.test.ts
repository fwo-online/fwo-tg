/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CHAT_MESSAGE_MAX_LENGTH, sanitizeChatText, validateChatText } from './index';

describe('sanitizeChatText', () => {
  it('strips control characters, DEL and invisible characters while keeping newlines and tabs', () => {
    expect(sanitizeChatText('a\u0000b\u0007c\u001fd\u007fe\u200Bf\u202Eg\uFEFFh')).toBe('abcdefgh');
    expect(sanitizeChatText('a\tb')).toBe('a b');
    expect(sanitizeChatText('line1\nline2')).toBe('line1\nline2');
  });

  it('normalizes CRLF and CR line endings to LF', () => {
    expect(sanitizeChatText('a\r\nb\rc')).toBe('a\nb\nc');
  });

  it('collapses spaces and excessive newlines', () => {
    expect(sanitizeChatText('  Hello\u200B   world \u0007\r\n\tnew  line\n\n\n\nend  ')).toBe(
      'Hello world\nnew line\n\nend',
    );
    expect(sanitizeChatText('a \n   \n  \n b')).toBe('a\n\nb');
  });
});

describe('validateChatText', () => {
  it('accepts valid text and returns the sanitized result', () => {
    expect(validateChatText('  Привет\u200B  мир  ')).toEqual({
      ok: true,
      text: 'Привет мир',
    });
  });

  it('rejects empty and whitespace-only messages', () => {
    for (const text of ['', '   ', ' \n\t ', '\u200B\u200B']) {
      expect(validateChatText(text)).toEqual({
        ok: false,
        error: 'Сообщение не может быть пустым',
      });
    }
  });

  it('rejects non-string input with the empty message error', () => {
    for (const value of [undefined, null, 42, {}, []]) {
      expect(validateChatText(value)).toEqual({
        ok: false,
        error: 'Сообщение не может быть пустым',
      });
    }
  });

  it('counts code points and rejects messages longer than the maximum length', () => {
    expect(validateChatText('😀'.repeat(CHAT_MESSAGE_MAX_LENGTH))).toEqual({
      ok: true,
      text: '😀'.repeat(CHAT_MESSAGE_MAX_LENGTH),
    });
    expect(validateChatText('😀'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1))).toEqual({
      ok: false,
      error: 'Сообщение слишком длинное (максимум 500 символов)',
    });
  });
});
