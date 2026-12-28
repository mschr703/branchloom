import { jointMessage } from '../shared/team-joint-messages';
import type { JointProjectFrame, JointProjectPreview, JointProjectRequest } from '../shared/team-joint-project';
import type { JointReceipt } from './team-joint-checkout';
import { containsKnownCredential } from './team-member-content-scan';
import { isGitBlob, jointBefore, MAX_WEB_BYTES, MAX_WEB_FILES, safeJointText, webType } from './team-joint-project-base';
import { projectDiff, projectDiffBudget } from './team-joint-project-diff';
import { captureJointPage } from './team-joint-project-capture';

export type JointWebFiles = Map<string, { bytes: Buffer; mime: string }>;
const isPage = (name: string) => /\.html?$/i.test(name);

function staticFile(path: string, mime: string, bytes: Buffer) {
  if (bytes.length > 4 * 1024 * 1024) return false;
  if (mime.startsWith('text/') || mime === 'image/svg+xml') return safeJointText(path, bytes);
  const head = bytes.subarray(0, 12).toString('latin1');
  const valid = mime === 'image/png' ? head.startsWith('\x89PNG\r\n\x1a\n')
    : mime === 'image/jpeg' ? head.startsWith('\xff\xd8\xff')
    : mime === 'image/webp' ? head.startsWith('RIFF') && head.endsWith('WEBP')
    : mime === 'image/gif' ? /^GIF8[79]a/.test(head)
    : mime === 'font/woff' ? head.startsWith('wOFF') : mime === 'font/woff2' && head.startsWith('wOF2');
  return valid && !containsKnownCredential(bytes.toString('latin1'));
}

export class StaticSite {
  readonly files: JointWebFiles = new Map();
  private total = 0;
  incomplete = false;
  put(path: string, mime: string, bytes: Buffer) {
    if (this.files.size >= MAX_WEB_FILES || this.total + bytes.length > MAX_WEB_BYTES ||
      !staticFile(path, mime, bytes)) {
      this.incomplete = true;
      return;
    }
    this.files.set(path, { bytes, mime });
    this.total += bytes.length;
  }
  async frame(page: string | null, viewport: 'desktop' | 'mobile'): Promise<JointProjectFrame> {
    if (!page || !this.files.has(page)) return { kind: this.incomplete ? 'unavailable' : 'missing' };
    try { return await captureJointPage(this.files, page, viewport, this.incomplete); }
    catch { return { kind: 'failed' }; }
  }
}

/** Collect the very same buffers that form the receipt's checkout hash. Never reread a web path. */
export class JointProjectSnapshot {
  private readonly current = new StaticSite();
  private readonly base = new StaticSite();
  private readonly originals: Map<string, string>;
  private readonly changed: Set<string>;
  private readonly content = new Map<string, Buffer>();

  constructor(private readonly receipt: JointReceipt) {
    if (!receipt.paths || receipt.paths.length !== receipt.contributions.length) throw Error(jointMessage.local);
    this.changed = new Set(receipt.paths.flat());
    this.originals = new Map(receipt.comparison?.unchanged);
    this.base.incomplete = !!receipt.comparison?.limited;
  }

  collect = (path: string, bytes: Buffer) => {
    if (this.changed.has(path)) {
      if (bytes.length > 256 * 1024) throw Error(jointMessage.modified);
      this.content.set(path, bytes);
    }
    const mime = webType(path);
    if (!mime) return;
    if (this.receipt.comparison && !this.changed.has(path)) {
      // Git checkout filters and line ending conversions can affect unchanged assets too.
      const oid = this.originals.get(path);
      if (!oid || !isGitBlob(oid, bytes)) {
        this.current.incomplete = this.base.incomplete = true;
        return;
      }
      this.base.put(path, mime, bytes);
    }
    this.current.put(path, mime, bytes);
  };

  /** A removed HTML target is still selectable when it belonged to the verified base. */
  checkPages() {
    const removed = this.receipt.comparison?.before.filter(([path, oid]) => oid && webType(path) && isPage(path))
      .map(([path]) => path) ?? [];
    return [...new Set([...this.current.files.keys()].filter(isPage).concat(removed))].sort();
  }

  checkFrame = (page: string, viewport: 'desktop' | 'mobile') => this.current.frame(page, viewport);

  contributions() {
    return this.receipt.contributions.map(({ runId }, i) => ({
      runId, files: this.receipt.paths![i]!.map(path => ({
        path, data: this.content.get(path)?.toString('base64') ?? null,
      })),
    }));
  }

  async preview(folder: string, request: JointProjectRequest): Promise<JointProjectPreview> {
    const { fingerprint, commit, baseCommit, comparison, contributions, paths } = this.receipt;
    const viewport = request.viewport ?? 'desktop';
    const budget = projectDiffBudget();
    // Git enumerates paths in tree order. Receipts group them by contributing card.
    const previous = new Map(comparison?.before);
    const changes = contributions.flatMap(({ cardId }, i) => paths![i]!.map(path => {
      const oid = previous.get(path);
      const before = oid === null ? null : oid ? jointBefore(folder, path, oid) : undefined;
      const mime = webType(path);
      if (mime && before) this.base.put(path, mime, before);
      if (mime && before === undefined) this.base.incomplete = true;
      return projectDiff(path, cardId, before, this.content.get(path) ?? null, budget, !comparison);
    }));
    const pages = [...new Set([...this.current.files.keys(), ...this.base.files.keys()].filter(isPage))].sort();
    const page = request.page ?? (this.current.files.has('index.html') ? 'index.html'
      : pages.find(p => this.current.files.has(p) && /(^|\/)index\.html?$/i.test(p))
      ?? pages.find(p => this.current.files.has(p)) ?? pages[0] ?? null);
    if (page !== null && !pages.includes(page)) throw Error(jointMessage.changed);
    const current = await this.current.frame(page, viewport);
    const base: JointProjectFrame = comparison ? await this.base.frame(page, viewport) : { kind: 'legacy' };
    return { fingerprint, commit, baseCommit, pages, page, viewport, current, base, changes };
  }
}
