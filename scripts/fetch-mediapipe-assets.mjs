#!/usr/bin/env node
// Self-hosts the MediaPipe assets the app needs, into public/mediapipe/ (gitignored):
//   wasm/*                 copied from node_modules/@mediapipe/tasks-vision/wasm (installed by npm)
//   LICENSE.txt, NOTICE.txt  the package's Apache-2.0 licence and NOTICE, shipped next to the redistributed wasm
//   face_landmarker.task   downloaded (float16, v1; ~3.8 MB), size and SHA-256 verified
// Idempotent: files that are already present with the expected size (and hash for the model) are left alone.
// Hooked into predev / prebuild / pretest:e2e via `npm run assets`.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'mediapipe');
const wasmSrc = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');

export const MODEL = {
  file: 'face_landmarker.task',
  url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  size: 3_758_596,
  sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
};

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const size = async (p) => (await stat(p).catch(() => null))?.size ?? -1;
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;

async function copyWasm() {
  let names;
  try {
    // FilesetResolver.forVisionTasks(path) loads vision_wasm_internal.*; the ES-module
    // variant (vision_wasm_module_internal.*, ~15 MB) is only used with useModule=true.
    names = (await readdir(wasmSrc)).filter((n) => !n.startsWith('.') && !n.includes('_module_'));
  } catch {
    throw new Error(`${path.relative(root, wasmSrc)} not found: run \`npm ci\` first`);
  }
  if (names.length === 0) throw new Error(`${path.relative(root, wasmSrc)} is empty`);
  const dest = path.join(outDir, 'wasm');
  await mkdir(dest, { recursive: true });
  let copied = 0;
  let total = 0;
  for (const n of names) {
    const src = path.join(wasmSrc, n);
    const want = await size(src);
    total += want;
    if ((await size(path.join(dest, n))) === want) continue;
    await copyFile(src, path.join(dest, n));
    if ((await size(path.join(dest, n))) !== want) throw new Error(`copy of ${n} has the wrong size`);
    copied++;
  }
  console.log(`mediapipe wasm: ${names.length} files (${mb(total)}), ${copied} copied, ${names.length - copied} up to date`);
}

async function copyLicences() {
  const pkg = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision');
  for (const [from, to] of [['LICENSE', 'LICENSE.txt'], ['NOTICE', 'NOTICE.txt']]) {
    const want = await size(path.join(pkg, from));
    if (want < 0) throw new Error(`@mediapipe/tasks-vision/${from} not found`);
    if ((await size(path.join(outDir, to))) !== want) await copyFile(path.join(pkg, from), path.join(outDir, to));
  }
}

async function modelOk(p) {
  if ((await size(p)) !== MODEL.size) return false;
  return sha256(await readFile(p)) === MODEL.sha256;
}

async function download(url, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (i < attempts) await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
  throw lastErr;
}

async function fetchModel() {
  const dest = path.join(outDir, MODEL.file);
  if (await modelOk(dest)) {
    console.log(`${MODEL.file}: up to date (${mb(MODEL.size)})`);
    return;
  }
  console.log(`${MODEL.file}: downloading ${MODEL.url}`);
  const buf = await download(MODEL.url);
  if (buf.length !== MODEL.size) throw new Error(`${MODEL.file}: expected ${MODEL.size} bytes, got ${buf.length}`);
  if (sha256(buf) !== MODEL.sha256) throw new Error(`${MODEL.file}: SHA-256 mismatch`);
  const tmp = `${dest}.part`;
  await writeFile(tmp, buf);
  await rename(tmp, dest);
  console.log(`${MODEL.file}: ${mb(buf.length)} written`);
}

async function main() {
  await mkdir(outDir, { recursive: true });
  await copyWasm();
  await copyLicences();
  await fetchModel().catch(async (e) => {
    await rm(path.join(outDir, `${MODEL.file}.part`), { force: true });
    throw e;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`fetch-mediapipe-assets: ${e.message}`);
    process.exit(1);
  });
}
