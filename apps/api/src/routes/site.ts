import type { Context } from 'hono';
import type { AppEnv } from '../types';
import { coverUrl, getBookRow } from '../repositories/books';
import { readManifest } from '../pipelines/derived';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function indexHtml(c: Context<AppEnv>): Promise<string> {
  try {
    const response = await c.env.ASSETS.fetch(new URL('/index.html', c.req.url).toString());
    if (response.ok) return await response.text();
  } catch {
    // 静态资源缺失时退到最小壳
  }
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>墨寻 Inkseek</title></head><body><div id="root"></div></body></html>';
}

function injectMeta(html: string, meta: {
  title: string;
  description: string;
  image?: string;
  url: string;
  jsonLd?: Record<string, unknown>;
}): string {
  const tags = [
    `<meta name="description" content="${escapeHtml(meta.description)}">`,
    `<meta property="og:type" content="book">`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}">`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}">`,
    `<meta property="og:url" content="${escapeHtml(meta.url)}">`,
    ...(meta.image ? [`<meta property="og:image" content="${escapeHtml(meta.image)}">`] : []),
    `<meta name="twitter:card" content="summary_large_image">`,
    ...(meta.jsonLd
      ? [`<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>`]
      : [])
  ].join('\n');

  let output = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`);
  output = output.replace(/<meta\s+name="description"[^>]*>/gi, '');
  if (/<\/head>/i.test(output)) output = output.replace(/<\/head>/i, `${tags}\n</head>`);
  else output = `${tags}\n${output}`;
  return output;
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function seoBookHandler(c: Context<AppEnv>): Promise<Response> {
  const id = c.req.param('id');
  if (!id) return htmlResponse(await indexHtml(c));
  const book = await getBookRow(c.env.DB, id);
  if (!book || book.status !== 'published' || book.merged_into) return htmlResponse(await indexHtml(c));

  const title = `${book.title}${book.author_name ? ` - ${book.author_name}` : ''} | 墨寻 Inkseek`;
  const description = (book.description || `${book.title} 在线阅读、章节列表与下载。`).replace(/\s+/g, ' ').slice(0, 150);
  const image = new URL(coverUrl(book.cover_key), c.env.SITE_URL).toString();
  const url = `${c.env.SITE_URL}/book/${book.id}`;
  const html = await indexHtml(c);

  return htmlResponse(
    injectMeta(html, {
      title,
      description,
      image,
      url,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'Book',
        name: book.title,
        author: book.author_name ? { '@type': 'Person', name: book.author_name } : undefined,
        description,
        image,
        url,
        inLanguage: 'zh-CN',
        numberOfPages: book.chapter_count || undefined,
        genre: book.category_name || undefined
      }
    })
  );
}

export async function seoReadHandler(c: Context<AppEnv>): Promise<Response> {
  const id = c.req.param('id');
  const index = Number(c.req.param('chapter'));
  if (!id || !Number.isInteger(index) || index < 0) return htmlResponse(await indexHtml(c));
  const book = await getBookRow(c.env.DB, id);
  if (!book || book.status !== 'published' || book.merged_into) return htmlResponse(await indexHtml(c));
  const manifest = await readManifest(c.env, id);
  const chapter = manifest?.chapters[index];
  const title = `${chapter?.title || `第${index + 1}章`} - ${book.title} | 墨寻 Inkseek`;
  const description = `${book.title}${book.author_name ? `（${book.author_name}）` : ''} 第${index + 1}章在线阅读。`;
  const image = new URL(coverUrl(book.cover_key), c.env.SITE_URL).toString();
  const url = `${c.env.SITE_URL}/read/${book.id}/${index}`;
  const html = await indexHtml(c);
  return htmlResponse(injectMeta(html, { title, description, image, url }));
}

export async function sitemapHandler(c: Context<AppEnv>): Promise<Response> {
  const published = "b.status = 'published' AND b.merged_into IS NULL";
  const [books, categories, tags, authors] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id, updated_at FROM books WHERE status = 'published' AND merged_into IS NULL ORDER BY published_at DESC LIMIT 50000"
    ).all<{ id: string; updated_at: number }>(),
    c.env.DB.prepare(
      `SELECT c.slug FROM categories c WHERE EXISTS (SELECT 1 FROM books b WHERE b.category_id = c.id AND ${published})`
    ).all<{ slug: string }>(),
    c.env.DB.prepare(
      `SELECT t.slug FROM tags t WHERE EXISTS (
         SELECT 1 FROM book_tags bt JOIN books b ON b.id = bt.book_id WHERE bt.tag_id = t.id AND ${published}
       )`
    ).all<{ slug: string }>(),
    c.env.DB.prepare(
      `SELECT a.id FROM authors a WHERE EXISTS (SELECT 1 FROM books b WHERE b.author_id = a.id AND ${published})`
    ).all<{ id: string }>()
  ]);

  const bookUrls = books.results.map(row => {
    const lastmod = new Date(row.updated_at).toISOString();
    return `<url><loc>${escapeHtml(`${c.env.SITE_URL}/book/${row.id}`)}</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq></url>`;
  });
  const categoryUrls = categories.results.map(row =>
    `<url><loc>${escapeHtml(`${c.env.SITE_URL}/category/${row.slug}`)}</loc><changefreq>weekly</changefreq></url>`
  );
  const tagUrls = tags.results.map(row =>
    `<url><loc>${escapeHtml(`${c.env.SITE_URL}/tag/${row.slug}`)}</loc><changefreq>weekly</changefreq></url>`
  );
  const authorUrls = authors.results.map(row =>
    `<url><loc>${escapeHtml(`${c.env.SITE_URL}/author/${row.id}`)}</loc><changefreq>weekly</changefreq></url>`
  );

  const urls = [...bookUrls, ...categoryUrls, ...tagUrls, ...authorUrls].join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${escapeHtml(c.env.SITE_URL)}/</loc><changefreq>daily</changefreq></url>
<url><loc>${escapeHtml(c.env.SITE_URL)}/search</loc><changefreq>daily</changefreq></url>
${urls}
</urlset>`;
  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }
  });
}

export async function robotsHandler(c: Context<AppEnv>): Promise<Response> {
  const body = `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/admin\n\nSitemap: ${c.env.SITE_URL}/sitemap.xml\n`;
  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }
  });
}

export async function opensearchHandler(c: Context<AppEnv>): Promise<Response> {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>墨寻 Inkseek</ShortName>
  <Description>在字里行间，寻一本好书。</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <Url type="text/html" template="${escapeHtml(c.env.SITE_URL)}/search?q={searchTerms}"/>
  <Url type="application/json" template="${escapeHtml(c.env.SITE_URL)}/api/open/v1/search?q={searchTerms}"/>
</OpenSearchDescription>`;
  return new Response(xml, {
    headers: { 'Content-Type': 'application/opensearchdescription+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }
  });
}
