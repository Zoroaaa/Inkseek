import { Link } from 'react-router-dom';
import { BookOpen, Cloud, Search, Sparkles } from 'lucide-react';

export function AboutPage() {
  return (
    <div className="container-page py-12">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow mb-3">About</p>
        <h1 className="display text-4xl font-bold leading-tight text-ink-900 sm:text-5xl">
          墨寻，<br />把书库变成可以搜索的地方。
        </h1>
        <p className="mt-5 text-sm leading-7 text-ink-500">
          墨寻（Inkseek）是一个自建小说书库的检索与阅读站点。它把散落在硬盘和对象存储里的 TXT / EPUB
          文件，整理成有书名、作者、分类、标签和封面的书目，并提供在线阅读与下载开关。
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {[
            {
              icon: Search,
              title: '规则 + AI 识别',
              text: '先剥离精校版、全本、作者名等后缀，再用 AI 处理疑难文件名与简介，尽量还原真实书名和作者。'
            },
            {
              icon: BookOpen,
              title: '可读的章节',
              text: 'TXT 自动识别编码并切章，EPUB 解析目录与内嵌元数据，阅读器支持字号、行距和夜间模式。'
            },
            {
              icon: Cloud,
              title: 'Cloudflare 全栈',
              text: '运行在 Cloudflare Workers，数据在 D1，原文与封面在 R2，任务交给 Queues。'
            },
            {
              icon: Sparkles,
              title: '可接聚合搜索',
              text: '提供 Open API 与 OpenSearch 描述，后续可以接入 Atlas 等聚合搜索项目。'
            }
          ].map(item => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="card p-5">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-ink-900 text-paper">
                  <Icon className="h-4 w-4" />
                </span>
                <h2 className="display mt-3 text-lg font-bold text-ink-900">{item.title}</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-300">{item.text}</p>
              </div>
            );
          })}
        </div>

        <section className="mt-12 rounded-2xl border border-ink-900/10 bg-white/45 p-6">
          <h2 className="display text-xl font-bold text-ink-900">版权与使用说明</h2>
          <p className="mt-3 text-xs leading-6 text-ink-500">
            本站为个人书库检索工具，不主动提供他人作品的下载传播服务。书库中的内容仅用于个人学习、研究与交流，
            请勿用于商业用途。若你是权利人并认为某本书目侵犯了你的权益，请联系站点管理员，我们会及时下架处理。
            支持正版阅读，是让好故事继续被写下去的最好方式。
          </p>
        </section>

        <div className="mt-10 flex flex-wrap gap-3">
          <Link to="/search" className="btn-primary">开始找书</Link>
          <Link to="/" className="btn-ghost">返回首页</Link>
        </div>
      </div>
    </div>
  );
}
