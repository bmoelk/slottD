import { describe, it, expect } from 'vitest';
import { docsPack } from '../src/packs/docs.js';
import type { HookResult } from '../src/types.js';

describe('@slottd/pack-docs (error_codes)', () => {
  it('defines error_codes collection with required schema fields', () => {
    const col = docsPack.collections.error_codes;
    expect(col).toBeDefined();
    expect(col.name).toBe('error_codes');
    const fieldNames = col.fields.map((f) => f.name);
    expect(fieldNames).toContain('code');
    expect(fieldNames).toContain('slug');
    expect(fieldNames).toContain('service');
    expect(fieldNames).toContain('canonicalBaseUrl');
    expect(fieldNames).toContain('deprecatedBy');
  });

  it('rejects missing required fields via beforeCreate hook', async () => {
    const hook = docsPack.collections.error_codes.hooks?.beforeCreate;
    expect(hook).toBeDefined();

    const res = (await hook!({
      db: {} as any,
      env: {} as any,
      collection: 'error_codes',
      siteId: 'spectragql.dev',
      id: 'test-1',
      isDraft: false,
      force: false,
      data: { code: 'GQL-CFG-0001' },
    })) as HookResult;

    expect(res.status).toBe('error');
  });

  it('validates a complete error_codes payload via beforeCreate hook', async () => {
    const hook = docsPack.collections.error_codes.hooks?.beforeCreate;
    const res = (await hook!({
      db: {} as any,
      env: {} as any,
      collection: 'error_codes',
      siteId: 'spectragql.dev',
      id: 'test-2',
      isDraft: false,
      force: false,
      data: {
        code: 'GQL-CFG-0001',
        slug: 'gql-cfg-0001',
        service: 'spectragql',
        serviceLabel: 'SpectraGQL',
        stage: 'Startup (Auth)',
        title: 'Admin Token Required',
        nature: 'Missing token.',
        causes: JSON.stringify(['Unset env var']),
        remedies: JSON.stringify(['Set SPECTRA_ADMIN_TOKEN']),
        verification: 'Reload and confirm 200.',
        canonicalBaseUrl: 'https://spectragql.dev',
        repoDocUrl: 'https://github.com/brainendeavor/SpectraGQL/blob/main/docs/error-codes.md',
      },
    })) as HookResult;

    expect(res.status).toBe('ok');
  });
});
