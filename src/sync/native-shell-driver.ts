import { isSshUrl, type GitDriver, type GitDriverOptions, type GitReleaseResult, type TagDetails } from './driver.js';
import type { GitContentItem, SerializedGitFile } from './git-sync.js';

export class NativeShellGitDriver implements GitDriver {
  readonly engineName = 'Native Git CLI (Briefcase Bridge)';
  private readonly repoPath: string;
  private readonly branch: string;
  private readonly url: string;
  private readonly token?: string;
  private readonly contentSubpath: string;
  private readonly siteId: string;
  private readonly bridgeUrl: string;

  constructor(options: GitDriverOptions) {
    const globalProc = (globalThis as any).process;
    this.repoPath = options.repoPath || (typeof globalProc !== 'undefined' && globalProc?.cwd ? globalProc.cwd() : '');
    this.branch = options.branch || 'main';
    this.url = options.url || '';
    this.token = options.token;
    this.contentSubpath = options.contentPath ?? options.contentSubpath ?? '';
    this.siteId = options.siteId;
    this.bridgeUrl = options.bridgeUrl || (typeof globalProc !== 'undefined' && globalProc?.env?.SLOTTD_BRIDGE_URL ? globalProc.env.SLOTTD_BRIDGE_URL : 'http://127.0.0.1:8788');
  }

  private formatBridgeError(endpoint: string, res: Response, errJson: any): string {
    if (res.status === 404) {
      return (
        `Git Bridge at ${this.bridgeUrl} returned 404 for ${endpoint}. ` +
        `A stale git-bridge process is likely still running on port 8788 — restart 'npm run dev' (or check 'lsof -i :8788' to stop the old process).`
      );
    }
    return errJson.error || errJson.message || `Git Bridge ${endpoint} failed with HTTP ${res.status} ${res.statusText}`;
  }

  async listTags(): Promise<string[]> {
    let bridgeRes: Response;
    try {
      bridgeRes = await fetch(`${this.bridgeUrl}/exec/fetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoPath: this.repoPath, url: this.url, siteId: this.siteId }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (e: any) {
      throw new Error(
        `Git Bridge is unreachable at ${this.bridgeUrl} (${e.message}). Ensure SlottD Briefcase or Git Bridge is running on port 8788.`
      );
    }

    if (bridgeRes.ok) {
      const json: any = await bridgeRes.json();
      if (json.tags && Array.isArray(json.tags)) {
        return json.tags;
      }
      return [];
    }

    const errJson: any = await bridgeRes.json().catch(() => ({}));
    throw new Error(this.formatBridgeError('/exec/fetch', bridgeRes, errJson));
  }

  async getTagDetails(tag: string): Promise<TagDetails | null> {
    if (!tag) return null;
    try {
      const bridgeRes = await fetch(`${this.bridgeUrl}/exec/tag-details`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tag,
          repoPath: this.repoPath,
          url: this.url,
          siteId: this.siteId,
        }),
        signal: AbortSignal.timeout(5000),
      });

      if (bridgeRes.ok) {
        const json: any = await bridgeRes.json();
        if (json.success && json.message && (json.commitSha || json.author || json.message !== `Release ${tag}`)) {
          return {
            tag,
            commitSha: json.commitSha,
            message: json.message,
            author: json.author,
            date: json.date,
          };
        }
      }
    } catch {}
    return null;
  }

  async loadTagContent(tag: string): Promise<GitContentItem[]> {
    if (!tag) {
      throw new Error('Tag name is required to load content.');
    }

    let bridgeRes: Response;
    try {
      bridgeRes = await fetch(`${this.bridgeUrl}/exec/load`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tag,
          repoPath: this.repoPath,
          url: this.url,
          contentPath: this.contentSubpath,
          siteId: this.siteId,
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e: any) {
      throw new Error(
        `Git Bridge is unreachable at ${this.bridgeUrl} (${e.message}). Ensure SlottD Briefcase or Git Bridge is running on port 8788.`
      );
    }

    if (bridgeRes.ok) {
      const json: any = await bridgeRes.json();
      if (json.items && Array.isArray(json.items)) {
        return json.items;
      }
      return [];
    }

    const errJson: any = await bridgeRes.json().catch(() => ({}));
    throw new Error(this.formatBridgeError('/exec/load', bridgeRes, errJson));
  }

  async createRelease(options: {
    tag?: string;
    message: string;
    files: SerializedGitFile[];
    push?: boolean;
    force?: boolean;
    useLocal?: boolean;
    author?: { name: string; email: string };
  }): Promise<GitReleaseResult> {
    let bridgeRes: Response;
    try {
      bridgeRes = await fetch(`${this.bridgeUrl}/exec/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoPath: this.repoPath,
          url: this.url,
          branch: this.branch,
          contentPath: this.contentSubpath,
          tag: options.tag,
          message: options.message,
          push: options.push !== false,
          force: options.force === true || options.useLocal === true,
          useLocal: options.useLocal === true,
          siteId: this.siteId,
        }),
        signal: AbortSignal.timeout(30000),
      });
    } catch (e: any) {
      throw new Error(
        `Git Bridge is unreachable at ${this.bridgeUrl} (${e.message}). Ensure SlottD Briefcase or Git Bridge is running on port 8788.`
      );
    }

    if (bridgeRes.ok) {
      const json: any = await bridgeRes.json();
      return {
        commitSha: json.sha || 'bridge-commit',
        tagCreated: true,
        message: json.message || `Release tagged via Git Bridge.`,
        pushed: options.push !== false,
        contentPath: this.contentSubpath,
      };
    }

    const errJson: any = await bridgeRes.json().catch(() => ({}));
    if (bridgeRes.status === 409 || errJson.conflict) {
      const conflictErr: any = new Error(errJson.message || 'Upstream conflict detected');
      conflictErr.status = 409;
      conflictErr.conflict = true;
      conflictErr.conflictingFiles = errJson.conflictingFiles || [];
      conflictErr.remoteCommits = errJson.remoteCommits;
      throw conflictErr;
    }

    throw new Error(this.formatBridgeError('/exec/release', bridgeRes, errJson));
  }
}
