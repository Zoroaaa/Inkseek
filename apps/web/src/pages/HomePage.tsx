import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Layers, PenLine, Sparkles } from 'lucide-react';
import type { HomePayload } from '@inkseek/shared';
import { formatNumber } from '@inkseek/shared';
import { api } from '../lib/api';
import { SearchBar } from '../components/search/SearchBar';
import { BookGrid } from '../components/books/BookGrid';
import { SectionHeader } from '../components/layout/SectionHeader';
import { ErrorState } from '../components/ui/State';

const FALLBACK = '/fallback-cover.svg';

function HeroBooks({ books }: { books: HomePayload['latest'] }) {
  const single = books.length === 1;
  const positions = single
    ? ['left-1/2 -translate-x-1/2 rotate-2 top-12']
    : ['-rotate-6 left-2 top-14', 'rotate-3 left-1/2 -translate-x-1/2 top-0', 'rotate-12 right-0 top-24'];
  return (
    <div className="relative hidden h-[430px] lg:block" aria-hidden="true">
      {books.length >= 2 ? (
        <div className="absolute left-1/2 top-1/2 h-[360px] w-[250px] -translate-x-1/2 -translate-y-1/2 rounded-[28px] border border-ink-900/10 bg-white/30" />
      ) : null}
      {books.slice(0, 3).map((book, index) => {
        return (
          <Link
            key={book.id}
            to={`/book/${book.id}`}
            className={`group absolute ${positions[index]} w-[190px] overflow-hidden rounded-r-2xl rounded-l-md border border-ink-900/10 shadow-lift transition duration-500 hover:z-10 hover:-translate-y-2 hover:rotate-0`}
            style={{ zIndex: 3 - index }}
          >
            <div className="aspect-[3/4] bg-paper-2">
              <img
                src={book.coverUrl || FALLBACK}
                alt={book.title}
                className="h-full w-full object-cover"
                onError={event => {
                  const target = event.currentTarget;
                  if (!target.src.endsWith(FALLBACK)) target.src = FALLBACK;
                }}
              />
            </div>
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950/85 to-transparent p-3 pt-10">
              <p className="display line-clamp-1 text-sm font-bold text-white">{book.title}</p>
              <p className="mt-0.5 text-[10px] text-white/60">{book.authorName || '佚名'}</p>
            </div>
          </Link>
        );
      })}
      <div className="absolute bottom-2 left-6 flex items-center gap-2 rounded-full border border-ink-900/10 bg-paper/85 px-3 py-1.5 text-[10px] text-ink-300 shadow-paper backdrop-blur">
        <Sparkles className="h-3 w-3 text-vermilion" />
        新入库的书，正在等你翻开
      </div>
    </div>
  );
}

export function HomePage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['home'],
    queryFn: () => api<HomePayload>('/api/home'),
    staleTime: 60_000
  });

  return (
    <div>
      <section className="relative overflow-hidden border-b border-ink-900/[0.07]">
        <div
          className="pointer-events-none absolute -right-10 top-10 select-none font-display text-[22rem] leading-none text-ink-900/[0.035]"
          aria-hidden="true"
        >
          寻
        </div>
        <div className="container-page relative grid gap-10 py-16 lg:grid-cols-[1.15fr_0.85fr] lg:py-24">
          <div className="animate-fade-up">
            <p className="eyebrow">Inkseek · 墨寻藏书</p>
            <h1 className="display mt-4 text-balance text-[42px] font-bold leading-[1.12] tracking-tight text-ink-900 sm:text-6xl">
              在字里行间，
              <br />
              <span className="relative inline-block">
                <span className="relative z-10 text-vermilion">寻</span>
                <span className="absolute inset-x-0 bottom-1.5 z-0 h-3 bg-vermilion/15" />
              </span>
              一本好书。
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-relaxed text-ink-500 sm:text-base">
              一个自建小说书库的搜索入口。按书名、作者、分类或标签，找回你想读的那一本。
            </p>

            <SearchBar size="lg" className="mt-8 max-w-xl" />

            <div className="mt-8 flex flex-wrap gap-x-8 gap-y-3">
              {[
                { icon: BookOpen, value: data?.stats.books, label: '本书' },
                { icon: PenLine, value: data?.stats.authors, label: '位作者' },
                { icon: Layers, value: data?.stats.chapters, label: '章' }
              ].map(item => {
                const Icon = item.icon;
                return (
                  <div key={item.label} className="flex items-center gap-2 text-xs text-ink-300">
                    <span className="grid h-8 w-8 place-items-center rounded-full border border-ink-900/10 bg-white/50">
                      <Icon className="h-3.5 w-3.5 text-ink-500" />
                    </span>
                    <span>
                      <strong className="display text-base font-bold text-ink-900">
                        {item.value === undefined ? '—' : formatNumber(item.value)}
                      </strong>{' '}
                      {item.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <HeroBooks books={data?.latest.slice(0, 3) || []} />
        </div>
      </section>

      {data?.announcement ? (
        <div className="container-page mt-6">
          <div className="rounded-xl border border-vermilion/20 bg-vermilion/5 px-4 py-3 text-xs text-vermilion-dark">
            {data.announcement}
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="container-page mt-10">
          <ErrorState message="首页数据加载失败" retry={() => refetch()} />
        </div>
      ) : null}

      {isLoading ? (
        <div className="container-page mt-12 grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="aspect-[3/4] rounded-2xl skeleton" />
          ))}
        </div>
      ) : null}

      {data ? (
        <>
          {data.categories.length ? (
            <section id="categories" className="container-page mt-16">
              <SectionHeader eyebrow="Browse" title="按分类找书" description="从熟悉的方向进入，往往比漫无目的地搜索更快。" />
              <div className="flex flex-wrap gap-2">
                {data.categories.map(category => (
                  <Link
                    key={category.id}
                    to={`/category/${category.slug}`}
                    className="group flex items-center gap-2 rounded-full border border-ink-900/10 bg-white/50 px-4 py-2 text-sm text-ink-700 transition hover:border-ink-900/25 hover:bg-white"
                  >
                    {category.name}
                    <span className="text-[10px] text-ink-300 group-hover:text-vermilion">{category.bookCount}</span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          <section className="container-page mt-16">
            <SectionHeader
              eyebrow="Fresh"
              title="新入库"
              description="最近整理上架的书。"
              action={{ label: '浏览全部', to: '/search?sort=latest' }}
            />
            <BookGrid books={data.latest} />
          </section>

          <section className="container-page mt-16">
            <SectionHeader
              eyebrow="Popular"
              title="被读得最多"
              description="从别人的选择里，发现下一本。"
              action={{ label: '完整榜单', to: '/rank' }}
            />
            <BookGrid books={data.popular} />
          </section>

          {data.random.length ? (
            <section className="container-page mt-16">
              <SectionHeader eyebrow="Serendipity" title="随机漫游" description="没有目标的时候，交给缘分。" />
              <BookGrid books={data.random} className="lg:grid-cols-4" />
            </section>
          ) : null}

          <section className="container-page mt-20">
            <div className="relative overflow-hidden rounded-3xl bg-ink-950 p-8 text-paper sm:p-12">
              <div className="pointer-events-none absolute -right-8 -top-10 font-display text-[12rem] leading-none text-paper/[0.04]">
                墨
              </div>
              <p className="eyebrow text-vermilion">Inkseek Library</p>
              <h2 className="display mt-3 max-w-2xl text-3xl font-bold leading-tight sm:text-4xl">
                书不在多，能找到就好。
              </h2>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-paper/55">
                墨寻把散落在硬盘里的小说整理成可检索、可阅读的书库。书名、作者、分类、标签，都由规则与 AI 一起完成。
              </p>
              <Link to="/about" className="btn-primary mt-7">
                了解墨寻
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
