import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface PublicDriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  webViewLink: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function inferMimeTypeFromEntry(name: string, chunk: string): string {
  const lowerName = name.toLowerCase();
  const lowerChunk = chunk.toLowerCase();

  if (lowerName.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lowerName.endsWith('.xls')) {
    return 'application/vnd.ms-excel';
  }
  if (lowerName.endsWith('.csv')) {
    return 'text/csv';
  }
  if (lowerName.endsWith('.tsv')) {
    return 'text/tab-separated-values';
  }
  if (lowerName.endsWith('.pdf')) {
    return 'application/pdf';
  }
  if (lowerName.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lowerName.endsWith('.doc')) {
    return 'application/msword';
  }
  if (lowerName.endsWith('.rtf')) {
    return 'application/rtf';
  }
  if (lowerName.endsWith('.txt')) {
    return 'text/plain';
  }
  if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    return 'text/html';
  }
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
    return 'text/markdown';
  }
  if (lowerName.endsWith('.epub')) {
    return 'application/epub+zip';
  }
  if (lowerName.endsWith('.mobi')) {
    return 'application/x-mobipocket-ebook';
  }
  if (lowerName.endsWith('.odt')) {
    return 'application/vnd.oasis.opendocument.text';
  }
  if (lowerName.endsWith('.pptx')) {
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
  if (lowerName.endsWith('.ppt')) {
    return 'application/vnd.ms-powerpoint';
  }
  if (
    lowerChunk.includes('/folders/') ||
    lowerChunk.includes('folderview') ||
    lowerChunk.includes('alt="folder"') ||
    lowerChunk.includes('alt="google drive folder"')
  ) {
    return 'application/vnd.google-apps.folder';
  }
  if (lowerChunk.includes('/spreadsheets/') || lowerChunk.includes('spreadsheet')) {
    return 'application/vnd.google-apps.spreadsheet';
  }
  if (
    lowerChunk.includes('/document/') ||
    lowerChunk.includes('docs.google.com/document') ||
    lowerChunk.includes('kix') ||
    lowerChunk.includes('google docs') ||
    lowerChunk.includes('google document')
  ) {
    return 'application/vnd.google-apps.document';
  }
  return 'application/octet-stream';
}

function parseEmbeddedFolderHtml(html: string, folderId: string): PublicDriveFileEntry[] {
  const entries: PublicDriveFileEntry[] = [];
  const seenIds = new Set<string>();

  const entryMarkerRegex = /id=["']entry-([a-zA-Z0-9_-]{10,})["']/g;
  const matches = Array.from(html.matchAll(entryMarkerRegex));

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const fileId = match[1]?.trim();
    if (!fileId || fileId === folderId || seenIds.has(fileId)) continue;

    const startIdx = match.index ?? 0;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index ?? html.length) : Math.min(html.length, startIdx + 3500);
    const chunk = html.slice(startIdx, endIdx);

    const titleMatch = chunk.match(/class=["'][^"']*flip-entry-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const strippedTagTitle = titleMatch?.[1]?.replace(/<[^>]+>/g, '').trim() || '';
    const fallbackMatch = chunk.match(/class=["'][^"']*flip-entry-title[^"']*["'][^>]*>([^<]+)</i);
    const rawTitle = strippedTagTitle || fallbackMatch?.[1]?.trim() || '';
    const cleanTitle = decodeHtmlEntities(rawTitle).trim();
    if (!cleanTitle) continue;

    const mimeType = inferMimeTypeFromEntry(cleanTitle, chunk);
    const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
    const isGoogleDoc = mimeType === 'application/vnd.google-apps.document';
    const isFolder = mimeType === 'application/vnd.google-apps.folder';
    const webViewLink = isFolder
      ? `https://drive.google.com/drive/folders/${fileId}`
      : isGoogleSheet
        ? `https://docs.google.com/spreadsheets/d/${fileId}/edit`
        : isGoogleDoc
          ? `https://docs.google.com/document/d/${fileId}/edit`
          : `https://drive.google.com/file/d/${fileId}/view`;

    seenIds.add(fileId);
    entries.push({
      id: fileId,
      name: cleanTitle,
      mimeType,
      webViewLink,
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

async function createServer() {
  const app = express();
  const PORT = 3000;

  // Public Google Drive folder scanner (uses embeddedfolderview for shared "Anyone with the link" folders)
  app.get('/api/drive/public-folder', async (req, res) => {
    const rawFolderId = typeof req.query.folderId === 'string' ? req.query.folderId.trim() : '';
    if (!DRIVE_ID_REGEX.test(rawFolderId)) {
      res.status(400).json({ error: 'Invalid Google Drive folderId.' });
      return;
    }

    try {
      const targetUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(rawFolderId)}`;
      const upstream = await fetch(targetUrl, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });

      if (!upstream.ok) {
        res.status(upstream.status).json({
          error: `Google Drive folder returned HTTP ${upstream.status}. Ensure sharing is "Anyone with the link can view".`,
        });
        return;
      }

      const html = await upstream.text();
      if (
        html.includes('accounts.google.com/ServiceLogin') ||
        html.includes('Sign in - Google Accounts')
      ) {
        res.status(403).json({
          error: 'Google Drive folder is private. Set sharing to "Anyone with the link can view" or reconnect Google Drive.',
        });
        return;
      }

      const files = parseEmbeddedFolderHtml(html, rawFolderId);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({ files });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to scan public Google Drive folder.';
      res.status(502).json({ error: message });
    }
  });

  // Public Google Drive file / Google Sheet exporter (bypasses browser CORS for shared links)
  app.get('/api/drive/public-file', async (req, res) => {
    const rawFileId = typeof req.query.fileId === 'string' ? req.query.fileId.trim() : '';
    const mimeType = typeof req.query.mimeType === 'string' ? req.query.mimeType.trim() : '';

    if (!DRIVE_ID_REGEX.test(rawFileId)) {
      res.status(400).json({ error: 'Invalid Google Drive fileId.' });
      return;
    }

    const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
    const candidateUrls = isGoogleSheet
      ? [
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(rawFileId)}/export?format=xlsx`,
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawFileId)}&export=download&confirm=t`,
        ]
      : [
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawFileId)}&export=download&confirm=t`,
          `https://drive.google.com/uc?export=download&id=${encodeURIComponent(rawFileId)}&confirm=t`,
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(rawFileId)}/export?format=xlsx`,
        ];

    for (const url of candidateUrls) {
      try {
        const upstream = await fetch(url, {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
          },
          redirect: 'follow',
        });

        if (!upstream.ok) continue;

        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        const arrayBuf = await upstream.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);

        // Skip HTML login / virus-warning pages if we got an HTML response instead of file bytes
        if (contentType.includes('text/html')) {
          const preview = buffer.subarray(0, 512).toString('utf8').toLowerCase();
          if (preview.includes('<html') || preview.includes('<!doctype')) {
            continue;
          }
        }

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader(
          'Content-Type',
          contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.send(buffer);
        return;
      } catch {
        // Try next candidate URL
      }
    }

    res.status(403).json({
      error: 'Could not download public Drive file. Ensure the file is shared as "Anyone with the link can view" or reconnect Google Drive.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Memorizer Admin server running on http://0.0.0.0:${PORT}`);
  });
}

createServer();
