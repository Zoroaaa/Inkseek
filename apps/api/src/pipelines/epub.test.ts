import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { parseEpub } from './epub';

function buildEpub(): Uint8Array {
  const container = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns:opf="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>测试之书</dc:title>
    <dc:creator>测试作者</dc:creator>
    <dc:description>这是一本测试 EPUB。</dc:description>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const ch1 = `<html><head><title>第一章</title></head><body><h1>第一章 开始</h1><p>这是第一章的正文内容，足够长以通过过滤。</p><p>继续阅读。</p></body></html>`;
  const ch2 = `<html><head><title>第二章</title></head><body><h1>第二章 风起</h1><p>这是第二章的正文内容，也足够长。</p></body></html>`;

  return zipSync({
    'META-INF/container.xml': strToU8(container),
    'OEBPS/content.opf': strToU8(opf),
    'OEBPS/ch1.xhtml': strToU8(ch1),
    'OEBPS/ch2.xhtml': strToU8(ch2)
  });
}

describe('parseEpub', () => {
  it('解析 OPF 元数据与 spine 章节', () => {
    const result = parseEpub(buildEpub());
    expect(result.title).toBe('测试之书');
    expect(result.author).toBe('测试作者');
    expect(result.description).toContain('测试 EPUB');
    expect(result.chapters.length).toBe(2);
    expect(result.chapters[0]?.title).toContain('第一章');
    expect(result.chapters[0]?.content).toContain('继续阅读');
  });
});
