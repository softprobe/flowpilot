import { describe, expect, it } from 'vitest';
import { configSchema } from '../src/model.js';

const target = { baseUrl: 'https://example.test' };

describe('execution configuration', () => {
  it('defaults the whole section and omitted fields to e2e and heal', () => {
    for (const execution of [undefined, {}, { defaultTimeoutMs: 1000 }]) {
      expect(configSchema.parse({ target, execution }).execution).toMatchObject({ runtime: 'e2e', mode: 'heal' });
    }
  });

  it('preserves explicit runtime and mode choices while defaulting the other field', () => {
    expect(configSchema.parse({ target, execution: { runtime: 'legacy' } }).execution).toMatchObject({
      runtime: 'legacy',
      mode: 'heal',
    });
    expect(configSchema.parse({ target, execution: { mode: 'strict' } }).execution).toMatchObject({
      runtime: 'e2e',
      mode: 'strict',
    });
  });
});
