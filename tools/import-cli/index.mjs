#!/usr/bin/env node
/**
 * 墨寻本地批量导入工具。
 * 扫描目录 → 计算 SHA-256 → 调用后台导入接口；重复文件由服务端哈希去重。
 *
 * 用法：
 *   node tools/import-cli/index.mjs --dir "D:\novels" --url https://inkseek.wort.uk \
 *     --email admin@example.com --password "******" [--concurrency 2] [--dry-run]
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    dir: '',
    url: 'http://127.0.0.1:8787',
    email: '',
    password: '',
    token: '',
    concurrency: 2,
    ext: 'txt,epub',
    dryRun: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--dir') args.dir = next, i += 1;
    else if (arg === '--url') args.url = next, i += 1;
    else if (arg === '--email') args.email = next, i += 1;
    else if (arg === '--password') args.password = next, i += 1;
    else if (arg === '--token') args.token = next, i += 1;
    else if (arg === '--concurrency') args.concurrency = Number(next) || 2, i += 1;
    else if (arg === '--ext') args.ext = next, i += 1;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

function help() {
  console.log(`墨寻批量导入

  --dir <path>          必填，扫描目录
  --url <base>          站点地址，默认 http://127.0.0.1:8787
  --email <email>       管理员邮箱
  --password <password> 管理员密码
  --token <token>       已有登录 Token（可替代邮箱密码）
  --ext <list>          文件后缀，默认 txt,epub
  --concurrency <n>     并发上传数，默认 2
  --dry-run             只列出文件与哈希，不上传
`);
}

async function collectFiles(dir, extensions) {
  const output = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    throw new Error(`无法读取目录 ${dir}: ${error.message}`);
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      output.push(...(await collectFiles(full, extensions)));
    } else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase().slice(1))) {
      output.push(full);
    }
  }
  return output;
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', chunk => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function login(baseUrl, email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ email, password })
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error?.message || `登录失败（${response.status}）`);
  }
  return payload.data.token;
}

async function upload(baseUrl, token, file, hash) {
  const bytes = await readFile(file);
  const filename = encodeURIComponent(path.basename(file));
  const response = await fetch(`${baseUrl}/api/admin/import/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
      'x-file-name': filename,
      'x-file-hash': hash
    },
    body: bytes
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error?.message || `上传失败（${response.status}）`);
  }
  return payload.data;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return help();
  if (!args.dir) {
    help();
    process.exitCode = 1;
    return;
  }
  const baseUrl = args.url.replace(/\/+$/, '');
  const extensions = args.ext
    .split(',')
    .map(item => item.trim().toLowerCase().replace(/^\./, ''))
    .filter(Boolean);

  const statInfo = await stat(args.dir);
  if (!statInfo.isDirectory()) throw new Error(`${args.dir} 不是目录`);

  const files = await collectFiles(args.dir, extensions);
  console.log(`发现 ${files.length} 个文件，后缀：${extensions.join(', ')}`);
  if (!files.length) return;

  if (args.dryRun) {
    for (const file of files) console.log(`[dry-run] ${file}  ${await hashFile(file)}`);
    return;
  }

  const token = args.token || (await login(baseUrl, args.email, args.password));
  const queue = [...files];
  const summary = { uploaded: 0, duplicate: 0, failed: 0 };

  async function worker(index) {
    while (queue.length) {
      const file = queue.shift();
      if (!file) return;
      const label = path.relative(args.dir, file);
      try {
        const hash = await hashFile(file);
        const result = await upload(baseUrl, token, file, hash);
        if (result.duplicate) {
          summary.duplicate += 1;
          console.log(`[dup] ${label}`);
        } else {
          summary.uploaded += 1;
          console.log(`[ok]  ${label} → ${result.bookId}`);
        }
      } catch (error) {
        summary.failed += 1;
        console.error(`[err] ${label}: ${error instanceof Error ? error.message : error}`);
      }
    }
  }

  const workers = Array.from({ length: Math.max(1, Math.min(8, args.concurrency)) }, (_, index) => worker(index));
  await Promise.all(workers);

  console.log(`\n完成：上传 ${summary.uploaded}，重复 ${summary.duplicate}，失败 ${summary.failed}`);
  if (summary.failed) process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
