#!/usr/bin/env node
/**
 * 全量下载一部漫画（默认从包子漫画取整话原图，含 VIP 话）。
 * 用法：
 *   node scripts/download.mjs bz:hanghaiwang-weitianrongyilang [--out D:/manjian-resources] [--limit N] [--from N]
 *   node scripts/download.mjs 505430            # 数字 id 走腾讯源（付费话只有首屏）
 *   --concurrency 4  同时下载几话（默认 3）
 */
import {mkdir, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {createTencentSource} from '../src/tencent-source.mjs';
import {createBaozimhSource, httpGet as bzGet, BAOZIMH_UA} from '../src/baozimh-source.mjs';

const args = process.argv.slice(2);
const rawId = (args.find((a) => !a.startsWith('--') && (a.includes(':') || /^\d+$/.test(a))) || '').trim();
if (!rawId) {
  console.error('用法: node scripts/download.mjs <bz:slug | 漫画数字ID> [--out 目录] [--limit N] [--from 章号] [--concurrency N]');
  process.exit(1);
}
const opt = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const outRoot = path.resolve(opt('out', 'D:/manjian-resources'));
const limit = Number(opt('limit', '0')) || 0;
const fromIndex = Number(opt('from', '1')) || 1;
const concurrency = Math.max(1, Math.min(6, Number(opt('concurrency', '3')) || 3));

const isBz = !/^\d+$/.test(rawId);
const source = isBz ? createBaozimhSource() : createTencentSource();
const comicId = isBz ? rawId.replace(/^bz:/, '') : rawId;
const comic = await source.detail(comicId);
const dir = path.join(outRoot, isBz ? comicId : comicId);
await mkdir(dir, {recursive: true});
await writeFile(path.join(dir, 'comic.json'), JSON.stringify(comic, null, 2));

const list = comic.chapters.filter((c) => Number(c.index) >= fromIndex).slice(0, limit || undefined);
console.log(`《${comic.title}》共 ${comic.chapters.length} 话，来源 ${isBz ? '包子漫画（整话原图）' : '腾讯动漫'}，本次下载 ${list.length} 话`);

const summary = {comicId, title: comic.title, source: isBz ? 'baozimh' : 'tencent', startedAt: new Date().toISOString(), chapters: [], images: 0, bytes: 0, failed: 0};
const saveSummary = () => writeFile(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2));

async function fetchImage(url) {
  if (url.includes('6wm.top')) {
    const res = await bzGet(url, {headers: {'User-Agent': BAOZIMH_UA, Referer: 'https://baozimh.org/', Accept: 'image/avif,image/webp,image/*,*/*;q=0.8'}, timeout: 40000});
    if (res.status !== 200) throw new Error('图片 ' + res.status);
    return res.body;
  }
  const res = await fetch(url, {headers: {'User-Agent': 'Mozilla/5.0', Referer: 'https://ac.qq.com/'}});
  if (!res.ok) throw new Error('图片 ' + res.status);
  return Buffer.from(await res.arrayBuffer());
}

async function runChapter(chapter, ordinal, total) {
  const folder = path.join(dir, String(chapter.index).padStart(4, '0') + '_' + chapter.cid + '_' + safe(chapter.title).slice(0, 30));
  const metaFile = path.join(folder, 'chapter.json');
  if (existsSync(metaFile)) { console.log(`[${ordinal}/${total}] 跳过已完成 ${chapter.title}`); return; }
  try {
    const data = await source.chapter(comicId, chapter.cid);
    await mkdir(folder, {recursive: true});
    const saved = [];
    for (const [n, img] of data.images.entries()) {
      const ext = /\.webp(\?|$)/i.test(img.url) || img.url.includes('6wm.top') ? '.webp' : '.jpg';
      const file = path.join(folder, String(n + 1).padStart(3, '0') + ext);
      const buf = await fetchImage(img.url);
      await writeFile(file, buf);
      summary.bytes += buf.length; summary.images += 1;
      saved.push({page: n + 1, file: path.basename(file), width: img.width, height: img.height, bytes: buf.length});
    }
    await writeFile(metaFile, JSON.stringify({...data, pages: saved}, null, 2));
    summary.chapters.push({id: chapter.cid, index: chapter.index, title: chapter.title, locked: Boolean(chapter.locked), preview: data.preview, imageCount: saved.length});
    console.log(`[${ordinal}/${total}] ${chapter.title} ${saved.length} 张`);
  } catch (error) {
    summary.failed += 1;
    summary.chapters.push({id: chapter.cid, index: chapter.index, title: chapter.title, locked: Boolean(chapter.locked), error: error.message});
    console.warn(`[${ordinal}/${total}] 失败 ${chapter.title}: ${error.message}`);
  }
  await saveSummary();
}

let cursor = 0;
let done = 0;
async function worker() {
  while (cursor < list.length) {
    const i = cursor++;
    await runChapter(list[i], i + 1, list.length);
    done += 1;
  }
}
await Promise.all(Array.from({length: concurrency}, worker));
summary.finishedAt = new Date().toISOString();
await saveSummary();
await source.close();
console.log(`完成：${summary.images} 张 / ${(summary.bytes / 1048576).toFixed(1)} MB，失败 ${summary.failed} 话 → ${dir}`);

function safe(s) { return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_'); }
