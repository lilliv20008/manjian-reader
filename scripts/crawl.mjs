#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sourceService } from '../src/tencent-source.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1]; };
if (args.includes('--help')) {
  console.log('Usage: node scripts/crawl.mjs [--seed] [--keyword TEXT] [--genre TEXT] [--page N] [--detail ID] [--chapter COMIC_ID CHAPTER_ID]');
  console.log('--seed refreshes data/seed-catalog.json from one live Tencent popular page (12 comics); chapters are fetched only when explicitly requested.');
} else {
  try {
    let result;
    const chapterAt = args.indexOf('--chapter');
    if (chapterAt >= 0) {
      result = await sourceService.chapter(args[chapterAt + 1], args[chapterAt + 2]);
    } else if (args.includes('--detail')) {
      result = await sourceService.detail(option('--detail'));
    } else {
      result = await sourceService.catalog({ keyword: option('--keyword', ''), genre: option('--genre', ''), page: Number(option('--page', '1')) });
      if (args.includes('--seed')) {
        if (result.stale || result.items.length < 12) throw new Error('A full fresh 12-comic catalog page is required to update seeds');
        const path = fileURLToPath(new URL('../data/seed-catalog.json', import.meta.url));
        await writeFile(path, JSON.stringify({ source: 'tencent', sourceUrl: result.sourceUrl, updatedAt: new Date().toISOString(), items: result.items.slice(0, 12) }, null, 2) + '\n', 'utf8');
        console.error('Updated data/seed-catalog.json with ' + result.items.slice(0, 12).length + ' real Tencent comics.');
      }
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ code: error.code || 'CRAWL_FAILED', status: error.status || 1, message: error.message }));
    process.exitCode = 1;
  } finally { await sourceService.close(); }
}
