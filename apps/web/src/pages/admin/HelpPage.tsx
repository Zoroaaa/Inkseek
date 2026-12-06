import { BookOpen, LifeBuoy, ListOrdered, Sparkles } from 'lucide-react';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';

interface GlossaryGroup {
  title: string;
  items: Array<{ term: string; desc: string }>;
}

const GLOSSARY: GlossaryGroup[] = [
  {
    title: '书籍状态',
    items: [
      {
        term: '已导入',
        desc: '原始文件已写入存储并建立书籍记录，但还没有解析出章节。此时书籍不会出现在前台，等待解析任务执行。'
      },
      {
        term: '待补全',
        desc: '章节已经解析完成，但元数据补全任务还没开始或还没结束。系统会自动把补全任务加入队列。'
      },
      {
        term: '整理中',
        desc: '补全任务正在执行：可能在进行基础信息识别、主角名识别、可信源抓取、封面下载或 AI 分类。超过判定时间没有心跳会转为僵死任务。'
      },
      {
        term: '待审核',
        desc: '补全完成，但置信度未达到自动发布阈值、缺少封面，或本次操作要求强制复核。需要人工在「待审核」页确认后发布。'
      },
      {
        term: '已发布 / 已隐藏',
        desc: '已发布表示前台可见；已隐藏表示下架但保留全部数据，可随时重新发布。两者在重新补全时都会保留原状态。'
      },
      {
        term: '已归档 / 失败',
        desc: '已归档通常来自合并操作，不再参与补全；失败表示解析或补全最终失败，可在书籍详情或任务中心查看原因并重试。'
      }
    ]
  },
  {
    title: '识别与补全',
    items: [
      {
        term: '基础信息识别',
        desc: '把文件名和正文开头交给 AI，识别书名、作者、别名、分类、标签、版本与连载状态。书名以文件名为准；作者等信息可以来自文件名或正文开头中明确写出的内容，没有明确写出时 AI 会留空，不会猜测编造。'
      },
      {
        term: '主角名识别',
        desc: '只在「文件名和正文都没有作者」时触发。截取正文开头若干字符交给 AI 提取主角名，用于百度百科词条旁证校验；不是用来生成简介。'
      },
      {
        term: '可信源',
        desc: '目前指百度百科与起点中文网。抓取顺序固定为百科优先，百科命中后不再请求起点；百科失败才回退起点。可信源返回的作者、简介、分类、标签优先于 AI 结果。'
      },
      {
        term: '百科校验',
        desc: '百度百科存在大量同名词条。系统会校验书名相似度、是否小说类词条、作者是否一致；没有作者时要求书名完全一致且词条提到作者或用主角名旁证。无法确认时宁可不采纳，也不写入错误数据。'
      },
      {
        term: '主角名旁证',
        desc: '当书籍和百科词条都缺少作者时，用正文识别出的主角名去匹配词条摘要：只有书名完全一致且词条提到该主角名，才认为百科词条属于这本书。'
      },
      {
        term: 'AI 补全',
        desc: '在可信源之后补齐分类、简介、标签与连载状态。标签只能从后台「AI 标签清单」中选择；可信源标签采用覆盖模式，不会与 AI 标签混合。'
      },
      {
        term: '置信度与自动发布阈值',
        desc: '置信度综合文件名规则、AI 判断、可信源命中和元数据完整度计算。达到「自动发布阈值」且具备封面时自动发布，否则进入待审核。'
      },
      {
        term: '字段锁定',
        desc: '后台手动修改过的书名、作者、简介、分类、标签、封面、连载状态、首发/完结时间会被锁定。重新补全和重新解析都会跳过已锁定字段。'
      }
    ]
  },
  {
    title: '重跑与维护',
    items: [
      {
        term: '重新补全元数据',
        desc: '基于现有章节重新执行识别、主角名识别、可信源抓取、百科校验、封面候选与 AI 补全，并重新计算置信度和发布状态。不会重新读取原始文件，也不会重新切分章节。'
      },
      {
        term: '重新解析原文',
        desc: '删除现有目录与章节分块，从存储中的原始文件重新解码、识别编码并切分章节，完成后自动再跑一次元数据补全。适合章节错乱、缺章或解析卡住。'
      },
      {
        term: '定时补全',
        desc: '按配置间隔，从「已解析出章节、但从未抓过元数据」的书籍中取一批入队补全。适合先关闭实时抓取快速入库，再慢慢补元数据。'
      },
      {
        term: 'AI 整理 / AI 查重',
        desc: '先按书名、作者、文件大小等规则判断重复；规则拿不准时再调用 AI 判断是否同一部作品。它不会合并书籍，只输出待处理结果供人工确认。'
      },
      {
        term: '问题数据',
        desc: '按规则集中扫描可疑数据，例如百科 logo 封面、百科作者不符、百科作者未校验、补全卡住、解析卡住。支持勾选后批量重跑补全或解析。'
      },
      {
        term: '合并',
        desc: '把当前书归档，并将标题、标签与缺失字段补到目标书。原始文件不会转移，需要在目标书上重新触发解析或补全。'
      },
      {
        term: '封面候选 / 兜底封面',
        desc: '抓取到的封面会先进入候选列表，按来源置信度选择；没有任何封面时生成一张 SVG 兜底封面，保证前台不出现破图。'
      },
      {
        term: '存储整理',
        desc: '上传时文件先放在 inbox/。分类确定后，自动移动到 library/分类/bookId/ 并按「书名 - 作者」重命名。关闭整理开关后保留 inbox 原路径。'
      }
    ]
  },
  {
    title: '任务与队列',
    items: [
      {
        term: '排队中 / 执行中',
        desc: '排队中表示任务已写入 D1 并投递到 Cloudflare Queues；执行中表示已有 Worker 认领。长任务每分钟续租一次心跳。'
      },
      {
        term: '僵死任务',
        desc: '任务处于执行中，但超过设定时间没有心跳（通常是 Worker 被平台中断）。回收时会优先重新入队；达到重试上限则标记为已放弃。'
      },
      {
        term: '已放弃 / 死信队列',
        desc: '已放弃表示重试次数耗尽，不会再自动执行。可在任务中心一键重试。死信队列用于接住队列本身投递失败的消息。'
      },
      {
        term: '解析 / 补全 / 索引 / 存储扫描',
        desc: '解析负责原文切章；补全负责元数据与封面；索引负责搜索与 Open API 数据；存储扫描负责从 S3 兼容存储发现新文件。它们都在同一个任务队列中执行。'
      }
    ]
  }
];

interface LifecycleStep {
  title: string;
  detail: string;
  result?: string;
}

const LIFECYCLE: LifecycleStep[] = [
  {
    title: '上传与去重',
    detail:
      '后台单文件、多选、文件夹导入或 CLI/S3 扫描把文件交给 API。系统先按格式检查大小上限，再计算 SHA-256；相同哈希的文件会记录为「重复」并跳过，不会创建新书。',
    result: '得到文件哈希与格式，决定是否继续入库。'
  },
  {
    title: '写入存储与建立书籍记录',
    detail:
      '原始文件写入 R2 私有桶 inbox/{bookId}/ 下，同时在 D1 创建书籍记录。文件名规则先解析书名、作者、连载状态与版本；即使规则失败也会入库，后续交给解析与 AI。',
    result: '书籍状态为「已导入」，导入记录进入排队。'
  },
  {
    title: '投递解析任务',
    detail:
      '系统创建 parse 任务并投递到 Cloudflare Queues，导入记录状态变为「排队中」。任务消息只携带书籍 ID，不携带正文，避免队列消息过大。',
    result: '任务中心出现一条解析任务。'
  },
  {
    title: '解析原文',
    detail:
      'TXT 会识别 UTF-8 / GB18030 / Big5 编码并切分章节；不超过切片阈值的 TXT 整本解析，超过阈值的按配置大小分片流式解析，内存不随文件变大。EPUB 会读取 OPF、spine 与内嵌封面。',
    result: '得到章节标题、章节正文、总字数、内嵌书名/作者/简介。'
  },
  {
    title: '写入章节派生数据',
    detail:
      '章节目录写入 derived/{bookId}/manifest.json，章节正文每 50 章一个分块写入 R2。D1 只保存章节数、字数等元数据，正文不进入 D1。',
    result: '阅读器可以按目录分页读取章节。'
  },
  {
    title: '更新书籍并自动进入补全',
    detail:
      '未锁定的书名、作者、简介、封面会用解析结果补上；书籍状态变为「待补全」，导入记录变为「已解析」，随后系统自动投递 enrich 任务。',
    result: '补全任务入队，书籍进入「整理中」。'
  },
  {
    title: '基础信息识别（按需）',
    detail:
      '当文件名规则置信度较低或缺少作者时，AI 才会介入。提示词规定：书名以文件名中的书名为准；作者、分类、标签等只采用文件名或正文开头中明确写出的内容，没有明确写出就留空，禁止猜测编造，避免跳过后续主角名识别。',
    result: '得到更可靠的书名、作者、别名、版本与初步分类。'
  },
  {
    title: '主角名识别（无作者时）',
    detail:
      '如果文件名和正文都没有作者，截取正文开头若干字符识别主角名。主角名只用于百度百科词条旁证，不会直接写进简介。',
    result: '得到主角名，供百科校验使用。'
  },
  {
    title: '可信源抓取',
    detail:
      '按配置顺序抓取：百度百科优先，百科成功则不再请求起点；百科无结果或抓取失败才回退起点中文网。直连被反爬挑战时，可回退到 Cloudflare 无头浏览器渲染。',
    result: '得到可信源返回的作者、简介、分类、标签、封面、首发/完结时间等。'
  },
  {
    title: '百科词条校验',
    detail:
      '系统校验书名相似度、是否小说类词条、作者是否一致。没有作者时要求书名完全一致且词条提到作者，或用主角名旁证；无法确认时宁可不采纳百科数据。上次数据来自百科但本次发现作者冲突时，会清空不可信内容并进入「问题数据」。',
    result: '确定百科结果是否可用；不可用时回退起点或只保留本地数据。'
  },
  {
    title: '封面候选与兜底封面',
    detail:
      '可信源返回的封面会下载到公开桶并进入候选列表，同一来源 URL 不会重复抓取；后台可以预览和切换。所有来源都没有封面时，生成一张 SVG 兜底封面。',
    result: '书籍始终有封面可用，且保留候选可切换。'
  },
  {
    title: 'AI 补全',
    detail:
      '当简介缺失、标签不足或分类缺失时，AI 生成分类、简介、标签与连载状态。分类会映射到固定分类列表；标签只能从「AI 标签清单」选择。可信源标签优先，AI 标签不会与可信源标签混合。',
    result: '元数据更完整；人工锁定的字段保持不变。'
  },
  {
    title: '置信度计算与发布判定',
    detail:
      '综合文件名规则、AI 判断、可信源命中、作者/简介/封面完整度计算置信度。达到自动发布阈值且具备封面时自动发布；否则进入待审核。已发布或已隐藏的书籍在重新补全时保留原状态。',
    result: '书籍变为「已发布」或「待审核」。'
  },
  {
    title: '落库、整理与索引',
    detail:
      '作者、分类、标签、首发/完结时间、封面写入 D1；原文从 inbox 移动到 library/{分类}/{bookId} 并按「书名 - 作者」重命名；同时更新搜索索引、Open API 数据与别名。',
    result: '导入记录变为「已完成」或「待审核」，书籍可在前台搜索。'
  },
  {
    title: '人工审核与后续维护',
    detail:
      '待审核的书籍可人工修改并发布；手动修改会锁定字段。之后可通过「定时补全」「问题数据」「重新补全元数据」「重新解析原文」「任务中心」处理异常，或重建搜索索引。',
    result: '形成从导入到发布、再到维护的闭环。'
  }
];

export function HelpPage() {
  return (
    <div>
      <AdminPageHeader
        title="帮助中心"
        description="后台名词解释与一本书从文件导入到前台发布的全生命周期说明。"
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <a href="#glossary" className="btn-ghost btn-sm">
          <LifeBuoy className="h-3.5 w-3.5" /> 名词与动作
        </a>
        <a href="#lifecycle" className="btn-ghost btn-sm">
          <ListOrdered className="h-3.5 w-3.5" /> 书籍全生命周期
        </a>
      </div>

      <div id="glossary" className="mb-6 scroll-mt-24">
        <div className="grid gap-4 xl:grid-cols-2">
          {GLOSSARY.map(group => (
            <AdminPanel key={group.title} title={group.title}>
              <dl className="space-y-3">
                {group.items.map(item => (
                  <div key={item.term} className="rounded-xl border border-ink-900/[0.06] bg-white/40 px-3.5 py-3">
                    <dt className="text-xs font-semibold text-ink-900">{item.term}</dt>
                    <dd className="mt-1 text-[11px] leading-relaxed text-ink-500">{item.desc}</dd>
                  </div>
                ))}
              </dl>
            </AdminPanel>
          ))}
        </div>
      </div>

      <div id="lifecycle" className="scroll-mt-24">
        <AdminPanel
          title="一本书导入后会发生什么"
          description="以 TXT / EPUB 上传为例；不同格式与设置会跳过或调整部分步骤。"
          actions={
            <span className="flex items-center gap-1 text-[11px] text-ink-300">
              <BookOpen className="h-3.5 w-3.5" /> 解析 → 补全 → 发布
            </span>
          }
        >
          <div className="relative space-y-0">
            {LIFECYCLE.map((step, index) => (
              <div key={step.title} className="relative flex gap-4 pb-6 last:pb-0">
                <div className="flex flex-col items-center">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-900 text-xs font-bold text-paper">
                    {index + 1}
                  </span>
                  {index < LIFECYCLE.length - 1 ? (
                    <span className="mt-1 w-px flex-1 bg-ink-900/15" aria-hidden />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1 rounded-xl border border-ink-900/[0.06] bg-white/40 px-4 py-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                    <Sparkles className="h-3.5 w-3.5 text-vermilion" />
                    {step.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-500">{step.detail}</p>
                  {step.result ? (
                    <p className="mt-2 text-[11px] leading-relaxed text-jade">
                      <span className="font-medium">结果：</span>
                      {step.result}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </AdminPanel>
      </div>

      <div className="mt-4 rounded-2xl border border-vermilion/20 bg-vermilion/[0.04] px-4 py-3 text-[11px] leading-relaxed text-ink-500">
        <b className="text-ink-900">记住两条原则：</b>
        文件名一定包含书名，书名以文件名为准；作者等信息只采用明确写出的内容，不猜测编造；百科数据宁可不用，也不写入无法确认归属的内容。
      </div>
    </div>
  );
}
