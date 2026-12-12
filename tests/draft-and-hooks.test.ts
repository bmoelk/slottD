import { describe, it, expect, vi } from 'vitest';
import app, { setSlottdConfig } from '../src/index.js';
import { runCheckPipeline, terminologyCheck, slotwireContractCheck } from '../src/checks/index.js';

describe('SlottD Dual-State Drafts & Standardized Lifecycle Hooks', () => {
  const mockEnv: any = {
    DB: {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnThis(),
        all: vi.fn().mockResolvedValue({
          results: [
            {
              id: 'doc-1',
              collection: 'projects',
              slug: 'freeformer',
              title: 'FreeFormer',
              status: 'published',
              draft_status: 'modified',
              data: JSON.stringify({ title: 'FreeFormer Live', description: 'Original description' }),
              draft_data: JSON.stringify({ title: 'FreeFormer Draft', description: 'Updated working draft' }),
              draft_updated_at: 1700000000000,
              created_at: 1690000000000,
              updated_at: 1690000000000,
            },
          ],
          meta: { changes: 0 },
        }),
        raw: vi.fn().mockResolvedValue([]),
        first: vi.fn().mockResolvedValue({
          id: 'doc-1',
          collection: 'projects',
          slug: 'freeformer',
          title: 'FreeFormer',
          status: 'published',
          draft_status: 'modified',
          data: JSON.stringify({ title: 'FreeFormer Live', description: 'Original description' }),
          draft_data: JSON.stringify({ title: 'FreeFormer Draft', description: 'Updated working draft' }),
          draft_updated_at: 1700000000000,
          created_at: 1690000000000,
          updated_at: 1690000000000,
        }),
        run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } }),
      }),
    },
    ENVIRONMENT: 'production',
    ADMIN_API_KEY: 'test-admin-secret',
  };

  it('rejects unauthenticated requests querying drafts or versions', async () => {
    const res = await app.fetch(
      new Request('https://cms.brainendeavor.com/items/projects?version=draft'),
      mockEnv
    );
    expect(res.status).toBe(401);
    const json: any = await res.json();
    expect(json.error).toBe('Unauthorized');
  });

  it('allows authenticated requests with version=draft and overlays working copy', async () => {
    const res = await app.fetch(
      new Request('https://cms.brainendeavor.com/items/projects?version=draft', {
        headers: {
          Authorization: 'Bearer test-admin-secret',
        },
      }),
      mockEnv
    );
    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.data[0].title).toBe('FreeFormer Draft');
    expect(json.data[0].draft_status).toBe('modified');
  });

  it('terminolgyCheck flags prohibited terms with origin attribution', async () => {
    const check = terminologyCheck({
      flaggedTerms: ['badword', 'legacy-tool'],
      severity: 'error',
    });

    const ctx = {
      changedItems: [
        {
          collection: 'projects',
          slug: 'freeformer',
          status: 'modified' as const,
          modifiedFields: ['description'],
          delta: { description: 'This uses a legacy-tool to process forms.' },
        },
      ],
    };

    const res = await check(ctx as any);
    expect(res.passed).toBe(false);
    expect(res.errors.length).toBe(1);
    expect(res.errors[0]).toContain("Found discouraged phrase 'legacy-tool'");

    const report = await runCheckPipeline([check], ctx as any);
    expect(report.status).toBe('error');
    expect(report.data?.errors[0]).toBe(
      "[Brand & Terminology Linter] Found discouraged phrase 'legacy-tool' in projects/freeformer.description"
    );
  });

  it('terminolgyCheck passes cleanly when no flagged terms exist', async () => {
    const check = terminologyCheck({
      flaggedTerms: ['badword'],
      severity: 'error',
    });

    const ctx = {
      changedItems: [
        {
          collection: 'projects',
          slug: 'freeformer',
          status: 'modified' as const,
          modifiedFields: ['description'],
          delta: { description: 'Clean architecture implementation.' },
        },
      ],
    };

    const report = await runCheckPipeline([check], ctx as any);
    expect(report.status).toBe('ok');
    expect(report.data?.summary.passed).toBe(1);
    expect(report.data?.errors.length).toBe(0);
  });

  it('runs /ext/bundle/validate and reports check pipeline results', async () => {
    setSlottdConfig({
      hooks: {
        onBeforePublish: async (ctx) => {
          return {
            status: 'warning',
            message: 'Completed with warnings',
            data: {
              summary: { totalChecks: 1, passed: 1, failed: 0, warningCount: 1 },
              checks: [],
              errors: [],
              warnings: ['[TestCheck] Notice only'],
            },
          };
        },
      },
    });

    const res = await app.fetch(
      new Request('https://cms.brainendeavor.com/ext/bundle/validate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-admin-secret',
        },
        body: JSON.stringify({ bundleSlug: 'q4-ventures' }),
      }),
      mockEnv
    );

    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.status).toBe('warning');
    expect(json.message).toBe('Completed with warnings');
  });

  it('serves /ext/briefcase/status with counts', async () => {
    const res = await app.fetch(
      new Request('https://cms.brainendeavor.com/ext/briefcase/status', {
        headers: {
          Authorization: 'Bearer test-admin-secret',
        },
      }),
      mockEnv
    );

    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.offline).toBe(false);
    expect(json).toHaveProperty('dirtyDraftCount');
  });

  it('updates title and strips stale core fields when existing data JSON contains legacy title/slug', async () => {
    const capturedUpdates: Array<{ sql: string; params: any[] }> = [];
    const legacyRow = {
      id: 'M1Ml6VoNSyFyljhSZ3keE',
      site_id: 'brainendeavor.com',
      collection: 'projects',
      slug: 'minimalist-phone',
      title: 'Minimalist Phone',
      status: 'published',
      draft_status: 'none',
      draft_data: null,
      draft_updated_at: null,
      data: JSON.stringify({
        title: 'Minimalist Phone',
        slug: 'minimalist-phone',
        collection: 'projects',
        description: 'Custom distraction-free Android launcher',
      }),
      created_at: 1690000000000,
      updated_at: 1690000000000,
    };

    const envWithCapture: any = {
      DB: {
        prepare: vi.fn((sqlStr: string) => {
          let boundParams: any[] = [];
          return {
            bind(...params: any[]) {
              boundParams = params;
              return this;
            },
            all: vi.fn(async () => {
              if (sqlStr.includes('update "documents"')) {
                capturedUpdates.push({ sql: sqlStr, params: boundParams });
              }
              return { results: sqlStr.includes('from "documents"') ? [legacyRow] : [], meta: { changes: 1 } };
            }),
            raw: vi.fn().mockResolvedValue([]),
            first: vi.fn(async () => (sqlStr.includes('from "documents"') ? legacyRow : null)),
            run: vi.fn(async () => {
              if (sqlStr.includes('update "documents"')) {
                capturedUpdates.push({ sql: sqlStr, params: boundParams });
              }
              return { success: true, meta: { changes: 1 } };
            }),
          };
        }),
      },
      ENVIRONMENT: 'production',
      ADMIN_API_KEY: 'test-admin-secret',
    };

    const res = await app.fetch(
      new Request('https://cms.brainendeavor.com/items/projects/M1Ml6VoNSyFyljhSZ3keE?site_id=brainendeavor.com', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-admin-secret',
        },
        body: JSON.stringify({
          id: 'M1Ml6VoNSyFyljhSZ3keE',
          collection: 'projects',
          title: 'Heretic Phone',
          slug: 'minimalist-phone',
          status: 'published',
          site_id: 'brainendeavor.com',
          description: 'Custom distraction-free Android launcher',
        }),
      }),
      envWithCapture
    );

    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.data.title).toBe('Heretic Phone');
    expect(json.data.slug).toBe('minimalist-phone');

    expect(capturedUpdates.length).toBe(1);
    const updateParams = capturedUpdates[0].params;
    expect(updateParams).toContain('Heretic Phone');
    const serializedData = updateParams.find((p) => typeof p === 'string' && p.startsWith('{'));
    expect(serializedData).toBeDefined();
    const parsedSavedData = JSON.parse(serializedData);
    expect(parsedSavedData.title).toBeUndefined();
    expect(parsedSavedData.slug).toBeUndefined();
    expect(parsedSavedData.collection).toBeUndefined();
    expect(parsedSavedData.description).toBe('Custom distraction-free Android launcher');
  });

  it('preserves title and slug changes on working draft save and cleans core fields on promote-draft', async () => {
    const capturedUpdates: Array<{ sql: string; params: any[] }> = [];
    const baseRow: any = {
      id: 'proj-draft-1',
      site_id: 'brainendeavor.com',
      collection: 'projects',
      slug: 'old-slug',
      title: 'Old Title',
      status: 'published',
      draft_status: 'none',
      draft_data: null,
      draft_updated_at: null,
      data: JSON.stringify({ title: 'Old Title', slug: 'old-slug', summary: 'Keep me' }),
      created_at: 1690000000000,
      updated_at: 1690000000000,
    };

    const envWithCapture: any = {
      DB: {
        prepare: vi.fn((sqlStr: string) => {
          let boundParams: any[] = [];
          return {
            bind(...params: any[]) {
              boundParams = params;
              return this;
            },
            all: vi.fn(async () => {
              if (sqlStr.includes('update "documents"')) {
                capturedUpdates.push({ sql: sqlStr, params: boundParams });
              }
              return { results: sqlStr.includes('from "documents"') ? [baseRow] : [], meta: { changes: 1 } };
            }),
            raw: vi.fn().mockResolvedValue([]),
            first: vi.fn(async () => (sqlStr.includes('from "documents"') ? baseRow : null)),
            run: vi.fn(async () => {
              if (sqlStr.includes('update "documents"')) {
                capturedUpdates.push({ sql: sqlStr, params: boundParams });
              }
              return { success: true, meta: { changes: 1 } };
            }),
          };
        }),
      },
      ENVIRONMENT: 'production',
      ADMIN_API_KEY: 'test-admin-secret',
    };

    // 1. Save working draft with new title & slug
    const draftRes = await app.fetch(
      new Request('https://cms.brainendeavor.com/items/projects/proj-draft-1?site_id=brainendeavor.com', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-admin-secret',
        },
        body: JSON.stringify({
          title: 'Heretic Phone Draft',
          slug: 'heretic-phone',
          draft: true,
          summary: 'Updated draft summary',
        }),
      }),
      envWithCapture
    );

    expect(draftRes.status).toBe(200);
    const draftJson: any = await draftRes.json();
    expect(draftJson.data.title).toBe('Heretic Phone Draft');
    expect(draftJson.data.slug).toBe('heretic-phone');

    const savedDraftJson = capturedUpdates[0].params.find((p) => typeof p === 'string' && p.startsWith('{'));
    const parsedDraft = JSON.parse(savedDraftJson);
    expect(parsedDraft.title).toBe('Heretic Phone Draft');
    expect(parsedDraft.slug).toBe('heretic-phone');

    // Simulate D1 holding that draft_data for promote-draft
    baseRow.draft_data = savedDraftJson;
    baseRow.draft_status = 'modified';

    // 2. Promote working draft to live
    const promoteRes = await app.fetch(
      new Request('https://cms.brainendeavor.com/items/projects/proj-draft-1/promote-draft?site_id=brainendeavor.com', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-admin-secret',
        },
      }),
      envWithCapture
    );

    expect(promoteRes.status).toBe(200);
    const promoteJson: any = await promoteRes.json();
    expect(promoteJson.data.title).toBe('Heretic Phone Draft');
    expect(promoteJson.data.slug).toBe('heretic-phone');

    const promotedUpdate = capturedUpdates[1].params;
    expect(promotedUpdate).toContain('Heretic Phone Draft');
    expect(promotedUpdate).toContain('heretic-phone');
    const promotedDataStr = promotedUpdate.find((p) => typeof p === 'string' && p.startsWith('{'));
    const parsedPromotedData = JSON.parse(promotedDataStr);
    expect(parsedPromotedData.title).toBeUndefined();
    expect(parsedPromotedData.slug).toBeUndefined();
    expect(parsedPromotedData.summary).toBe('Updated draft summary');
  });

  it('prefers canonical doc.title over stale data.title on GET single item', async () => {
    const rowWithStaleData = {
      id: 'proj-stale-1',
      site_id: 'brainendeavor.com',
      collection: 'projects',
      slug: 'heretic-phone',
      title: 'Heretic Phone',
      status: 'published',
      draft_status: 'none',
      draft_data: null,
      draft_updated_at: null,
      data: JSON.stringify({ title: 'Minimalist Phone', slug: 'minimalist-phone', description: 'Desc' }),
      created_at: 1690000000000,
      updated_at: 1690000000000,
    };

    const envStale: any = {
      DB: {
        prepare: vi.fn().mockReturnValue({
          bind: vi.fn().mockReturnThis(),
          all: vi.fn().mockResolvedValue({ results: [rowWithStaleData], meta: { changes: 0 } }),
          raw: vi.fn().mockResolvedValue([]),
          first: vi.fn().mockResolvedValue(rowWithStaleData),
          run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 0 } }),
        }),
      },
      ENVIRONMENT: 'production',
      ADMIN_API_KEY: 'test-admin-secret',
    };

    const res = await app.fetch(
      new Request('https://cms.brainendeavor.com/items/projects/proj-stale-1?site_id=brainendeavor.com', {
        headers: { Authorization: 'Bearer test-admin-secret' },
      }),
      envStale
    );

    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.data.title).toBe('Heretic Phone');
    expect(json.data.slug).toBe('heretic-phone');
  });
});
