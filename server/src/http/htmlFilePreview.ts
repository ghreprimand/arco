import path from 'node:path';
import type { FileHandle } from 'node:fs/promises';
import { generate, parse as parseCss, walk } from 'css-tree';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { isPathWithin } from '../fileAccessPolicy.js';

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; base-uri 'none'; form-action 'none'";
const MAX_ASSETS = 48;
const MAX_ASSET_BYTES = 24 * 1024 * 1024;
const MAX_STYLESHEET_BYTES = 256 * 1024;

const ELEMENTS = new Set((
  'html head body main header footer nav section article aside address div span p h1 h2 h3 h4 h5 h6 ' +
  'ol ul li dl dt dd table caption colgroup col thead tbody tfoot tr th td pre code kbd samp var ' +
  'a em strong b i u s small sub sup mark ins del q blockquote cite abbr time bdi bdo wbr br hr ' +
  'figure figcaption details summary img audio video source'
).split(' '));
const VOID = new Set(['col', 'wbr', 'br', 'hr', 'img', 'source']);
const ATTRIBUTES = new Set((
  'id class title lang dir role hidden alt width height rowspan colspan span scope open start reversed datetime'
).split(' '));
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon',
};
export const MEDIA_PREVIEW_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.oga': 'audio/ogg', '.flac': 'audio/flac',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
};

type Node = DefaultTreeAdapterTypes.ChildNode;
type OpenAsset = (file: string) => Promise<FileHandle>;
type ResourceKind = 'style' | 'image' | 'media';

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function relativeAsset(value: string, referer: string, root: string): string | undefined {
  let name: string;
  try { name = decodeURIComponent(value.trim().split(/[?#]/, 1)[0]); }
  catch { return undefined; }
  if (!name || /^\//.test(name) || /[\\:\x00-\x1f]/.test(name)) return undefined;
  const file = path.resolve(path.dirname(referer), name);
  if (!isPathWithin(root, file) || path.relative(root, file).split(path.sep).some(part => part.startsWith('.'))) return undefined;
  return file;
}

export async function buildHtmlFilePreview(source: string, document: string, openAsset: OpenAsset): Promise<string> {
  const root = path.dirname(document);
  const files = new Map<string, Buffer | undefined>();
  let remaining = MAX_ASSET_BYTES;
  let nodes = 0;

  async function resource(value: string, referer: string, kind: ResourceKind) {
    const file = relativeAsset(value, referer, root);
    if (!file || file === document) return;
    const extension = path.extname(file).toLowerCase();
    const mime = kind === 'style' ? (extension === '.css' ? 'text/css' : undefined)
      : kind === 'image' ? IMAGE_MIME[extension] : MEDIA_PREVIEW_MIME[extension];
    if (!mime) return;
    if (!files.has(file)) {
      if (files.size >= MAX_ASSETS) return;
      files.set(file, undefined);
      try {
        const handle = await openAsset(file);
        try {
          const { size } = await handle.stat();
          if (size === 0 || size > remaining || (kind === 'style' && size > MAX_STYLESHEET_BYTES)) return;
          const buffer = Buffer.alloc(size);
          let offset = 0;
          while (offset < size) {
            const { bytesRead } = await handle.read(buffer, offset, size - offset, offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          files.set(file, buffer.subarray(0, offset));
        } finally { await handle.close(); }
      } catch { return; } // Missing or unauthorized resources leave the rest of the document readable.
    }
    const data = files.get(file);
    if (!data) return;
    // Count repeated embeddings too. A document may reference one resource many times.
    if (data.length > remaining) return;
    remaining -= data.length;
    return { file, data: kind === 'style' ? data.toString('utf8') : `data:${mime};base64,${data.toString('base64')}` };
  }

  async function css(text: string, referer: string, context: 'stylesheet' | 'declarationList'): Promise<string> {
    try {
      const tree = parseCss(text, { context });
      const urls: Array<{ value: string }> = [];
      walk(tree, (node, item, list) => {
        if (node.type === 'Atrule' && node.name.toLowerCase() === 'import') list.remove(item);
        if (node.type === 'Url') urls.push(node);
      });
      for (const url of urls) url.value = (await resource(url.value, referer, 'image'))?.data ?? 'about:blank';
      // CSS in a style element is raw text in HTML. Prevent a closing tag from
      // escaping that element even if the CSS parser preserved an invalid rule.
      return generate(tree).replace(/<(?=\/style)/gi, '\\3c ');
    } catch { return ''; }
  }

  const policy = `<meta http-equiv="Content-Security-Policy" content="${CSP}">` +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>html { background: white; color: black; } img, audio, video { max-width: 100%; } body { overflow-wrap: anywhere; }</style>';

  async function render(node: Node, depth = 0): Promise<string> {
    if (++nodes > 20_000 || depth > 64) return '';
    if ('value' in node) return escapeHtml(node.value);
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return '';
    const { tagName, attrs, childNodes } = node;
    const attribute = (name: string) => attrs.find(attr => !attr.namespace && attr.name === name)?.value ?? '';
    if (tagName === 'style') {
      const text = childNodes.map(child => 'value' in child ? child.value : '').join('');
      return `<style>${await css(text, document, 'stylesheet')}</style>`;
    }
    if (tagName === 'link' && attribute('rel').toLowerCase() === 'stylesheet') {
      const stylesheet = await resource(attribute('href'), document, 'style');
      if (!stylesheet) return '';
      const media = attribute('media');
      return `<style${media ? ` media="${escapeHtml(media)}"` : ''}>${await css(stylesheet.data, stylesheet.file, 'stylesheet')}</style>`;
    }
    if (!ELEMENTS.has(tagName)) return '';
    const kept = attrs.filter(attr => !attr.namespace && (ATTRIBUTES.has(attr.name) || /^aria-[a-z-]+$/.test(attr.name)))
      .map(attr => ` ${attr.name}="${escapeHtml(attr.value)}"`);
    const style = attribute('style');
    // The head installs the content policy before any authored style applies.
    if (style && tagName !== 'html' && tagName !== 'head') kept.push(` style="${escapeHtml(await css(style, document, 'declarationList'))}"`);
    if (tagName === 'img' || tagName === 'audio' || tagName === 'video' || tagName === 'source') {
      const asset = await resource(attribute('src'), document, tagName === 'img' ? 'image' : 'media');
      if (asset) kept.push(` src="${asset.data}"`);
      if (tagName === 'audio' || tagName === 'video') kept.push(' controls preload="metadata"');
      if (tagName === 'video') {
        const poster = await resource(attribute('poster'), document, 'image');
        if (poster) kept.push(` poster="${poster.data}"`);
      }
    }
    const start = `<${tagName}${kept.join('')}>`;
    if (VOID.has(tagName)) return start;
    const children = [];
    for (const child of childNodes) children.push(await render(child, depth + 1));
    return start + (tagName === 'head' ? policy : '') + children.join('') + `</${tagName}>`;
  }

  const documentNode = parse(source).childNodes.find(node => 'tagName' in node && node.tagName === 'html');
  return documentNode ? '<!doctype html>' + await render(documentNode) : '';
}
