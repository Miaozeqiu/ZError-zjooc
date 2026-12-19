import { child, documents, nodes, query, one, click, pause, stableId, result, urlParts } from './host.js'
import { catalog, paperForURL, paperRules, questions } from './rules.js'

// Match by DOM ancestry, not by parallel array indices. Cards can lack headings.
function* courseTitles(document, rule, rows, offset) {
  const titles = new Map()
  const headings = yield* nodes(document, rule.rows + ' ' + rule.heading, rows.length, offset)
  for (const row of rows) {
    if (!row.selector) continue
    const heading = headings.find(node => node.selector?.startsWith(row.selector + ' > '))
      || (yield* nodes(document, child(row, rule.heading), 1))[0]
    if (heading) titles.set(row.selector, heading.attributes?.title?.trim() || heading.text)
  }
  return titles
}

function* completedRows(document, rule, end) {
  const completed = new Set()
  // At most "end" completed rows can precede this page's end, even in a long tree.
  for (let start = 0; start < end; start += 40) {
    const page = yield* query(document, rule.rows + ':has(' + rule.completed + ')', Math.min(40, end - start), start)
    for (const row of page.nodes) completed.add(row.selector)
    if (!page.truncated) break
  }
  return completed
}

function coursePath(doc) {
  const loc = urlParts(doc.url)
  return loc.host === 'www.zjooc.cn' && loc.path.match(/^(\/(?:ucenter|usercenter)\/student\/course\/study\/[\w-]+\/)(notice|plan|homework)\/?$/)
}

function* currentAssignment(document) {
  const paper = paperForURL(document.url)
  if (!paper || paper.stage !== 'do' || paper.kind === 'exam') return null
  const [heading] = yield* nodes(document, paperRules.title, 1)
  const [number] = paper.single ? yield* nodes(document, questions.singleNumber, 1) : []
  const current = Number(number?.text.match(/^\s*(\d+)/)?.[1])
  return result('assignment', '已在作答页，未跳转。核对作业名后，作答直接用 auto_answer，限定题号传 question_range，只读用 read_questions。', {
    title: heading?.text.trim().slice(0,320) || '', single_page: paper.single,
    ...(current > 0 && current <= 10000 ? { current_number: current } : {}),
  })
}

function* overview(args) {
  if (args.next_page || args.offset) return result('blocked', '翻页请使用对应的章节或作业列表。')
  const initial = (yield* documents())[0]
  let course = coursePath(initial)
  let title = ''
  if (!course) {
    if (!args.open_id && !args.title) return result('blocked','请从学生课表指定课程 id 或准确课名。')
    const opened = yield* catalogFlow({kind:'courses', open_id:args.open_id, title:args.title}, {exact:true})
    if (opened.status !== 'opened') return opened
    title = opened.items[0].title
    for (let attempt=0; attempt<8 && !course; attempt++) {
      yield* pause(200)
      course = coursePath((yield* documents())[0])
    }
    if (!course) return result('navigated','已点击进入学习，尚未确认课程页面，请核对页面，不重复点击。')
  } else if (args.open_id || args.title) {
    return result('blocked','当前已在课程中，请从课表选择指定课程，或不传课程参数查看当前课程。')
  }
  const summary = { title, chapters_checked: 0 }
  let offset = 0
  do {
    const page = yield* catalogFlow({kind:'chapters', offset}, {root:course[1], countProgress:offset === 0})
    if (page.status !== 'listed') return page
    if (!offset) summary.chapter_completed = page.chapter_completed
    else if (summary.chapter_total !== page.total) return result('partial','目录加载期间单元数量变化，请重新核对。')
    summary.chapter_total = page.total
    summary.chapters_checked += page.items.length
    const first = page.items.find(row => row.status !== 'complete')
    if (first) summary.first_unmarked = { ...first, status: 'unmarked' }
    offset = page.next_offset
  } while (summary.chapter_completed !== summary.chapter_total && !summary.first_unmarked && offset > 0 && offset < 400)
  const progress = summary.chapter_completed + '/' + summary.chapter_total + ' 个叶子单元有完成标记（已统计整个目录，无需逐页重读）。'
  const hw = yield* catalogFlow({kind:'homework'}, {root:course[1]})
  if (hw.status !== 'listed') return result('partial', '已读取章节，作业列表未确认。' + hw.message, summary)
  const items = hw.items.map(item => ({ ...item, status: item.status.startsWith(item.title)
    ? item.status.slice(item.title.length).trim() : item.status }))
  const available = items.filter(item => /去作业$/.test(item.status)).length
  const coverage = items.length === hw.total ? '已读完本页' : '本页仅核实'
  // Use literal title prefixes only. They do not establish assignment type or submission status.
  const reports = items.filter(item => /^实验报告/.test(item.title)).length
  const assignments = items.filter(item => /^作业/.test(item.title)).length
  const breakdown = reports || assignments
    ? '按标题开头统计：“实验报告”' + reports + '项、“作业”' + assignments + '项、其他' + (items.length - reports - assignments) + '项。'
    : ''
  return result('overview', progress + coverage + items.length + '项作业，其中' + available +
    '项显示“去作业”。' + breakdown + '该按钮仅表示可进入，当前列表无法确认是否已交，无需重读同页。', {
    ...summary, homework_total:hw.total, items, next_offset:hw.next_offset,
  })
}

export function* catalogFlow(args, options = {}) {
  const rule = catalog[args.kind]
  if (!rule) return result('unsupported', '该类型没有仓库规则。')
  if (rule.summary) return yield* overview(args)
  const inScope = document => {
    const location = urlParts(document.url)
    return (!rule.host || location.host === rule.host) && (!rule.path || new RegExp(rule.path).test(location.path))
  }
  if (rule.inspectOnly && (args.open_id || args.title || args.next_page)) {
    return result('blocked', '课程详情只读，不点击参加、联系、支付或其他按钮。')
  }
  const initial = yield* documents()
  const assignment = yield* currentAssignment(initial[0])
  if (assignment) return assignment
  let all = initial.filter(inScope)
  const current = coursePath(initial[0])
  if (options.root && current?.[1] !== options.root) return result('blocked','当前课程已发生变化。')
  if (rule.menu && current && current[2] !== rule.route) {
    if (args.open_id || args.title || args.next_page) return result('not_found', '请先在目标列表读取最新条目。')
    const options = (yield* nodes(initial[0], '.course_nav li.el-menu-item', 40))
      .filter(row => row.visible && !row.disabled && row.text.trim() === rule.menu)
    if (options.length !== 1) return result('not_found', '未找到唯一课程菜单。')
    yield* click(initial[0], options[0])
    all = []
    for (let attempt = 0; attempt < 8; attempt++) {
      yield* pause(250)
      const doc = (yield* documents())[0]
      const path = coursePath(doc)
      if (!path || path[1] !== current[1]) return result('blocked', '课程发生变化，已停止。')
      if (path[2] === rule.route && ((yield* nodes(doc, rule.rows, 1)).length || (rule.empty && attempt === 7))) { all = [doc]; break }
    }
    if (!all.length) return result('navigated', '已切换课程菜单，尚未读到条目，请稍后重读列表。')
  }
  if (args.next_page) {
    let changed = false
    for (const document of all) {
      if (!rule.next) break
      const next = yield* one(document, rule.next, true)
      if (next && !next.disabled) { yield* click(document, next); changed = true; break }
    }
    if (!changed) return result('no_next_page', '未观察到可用的下一页控件。')
    yield* pause(250)
    all = (yield* documents()).filter(inScope)
  }
  for (const document of all) {
    // The index is only a lookup hint. Verify the fresh document, path and title before clicking.
    const indexed = args.open_id?.match(/^(\d{1,5}):[a-f0-9]+-[a-f0-9]+$/)
    const offset = indexed ? Number(indexed[1]) : args.offset || 0
    if (offset > 10000) return result('not_found', '条目位置无效，请重新读取列表。')
    const found = yield* query(document, rule.rows, indexed ? 1 : 40, offset)
    if (!found.nodes.length) {
      if (rule.empty && !found.total && !args.open_id && !args.title && !args.offset) {
        const empty = yield* one(document, rule.empty, true)
        if (empty && /^(暂无数据|暂无作业|暂无相关数据)$/.test(empty.text.trim()) &&
            !(yield* nodes(document, '.el-loading-mask', 40)).some(mask => mask.visible)) {
          return result('listed','当前筛选下网页明确显示暂无数据。',{items:[],total:0,next_offset:-1})
        }
      }
      continue
    }
    const titles = rule.heading ? yield* courseTitles(document, rule, found.nodes, offset) : null
    if (rule.inspectOnly) {
      const row = found.nodes[0]
      const title = titles.get(row.selector)?.trim()
      if (found.total !== 1 || !title) continue
      const facts = (yield* nodes(document, child(row, '.course-summary .item, button.btn-operation'), 16))
        .filter(node => node.visible).map(node => node.text.replace(/\s+/g, ' ').trim()).filter(Boolean)
      return result('listed', '已读取课程详情。正在开课或立即参加不代表免费，未报名。', {
        total: 1, next_offset: -1, items: [{ id: stableId([document, title]), title: title.slice(0, 320), kind: args.kind,
          status: facts.join(' · ').slice(0, 500), url: document.url.split(/[?#]/)[0] }],
      })
    }
    // ZJOOC normally puts both resource type and completion on the same icon.
    // Verify DOM ancestry before using the fast path. Extra markers require a separate scan.
    const iconPage = args.kind === 'chapters'
      ? yield* query(document, rule.rows + ' :is(.iconfont,.complete)', found.nodes.length, offset) : null
    const icons = iconPage?.nodes || []
    const aligned = iconPage?.total === found.total && found.nodes.every((row, index) =>
      row.selector && icons[index]?.selector?.startsWith(row.selector + ' > '))
    const completed = rule.completed && !indexed && !aligned ? yield* completedRows(document, rule, offset + found.nodes.length) : null
    const items = []
    for (const node of found.nodes) {
      if (!node.selector) continue
      const title = (titles?.get(node.selector) || node.attributes.title || node.text).replace(/\s+/g, ' ').trim().slice(0, 320)
      if (['discover', 'homework'].includes(args.kind) && !titles?.get(node.selector)?.trim()) continue
      const classes = icons.find(icon => icon.selector?.startsWith(node.selector + ' > '))?.attributes.class?.split(/\s+/)
      const resource = classes?.includes('icon-shipin') ? 'video' : classes?.includes('icon-iconset0387') ? 'document' : ''
      const done = rule.completed && (aligned ? classes?.includes('complete')
        : indexed ? (yield* nodes(document, child(node, rule.completed), 1)).length > 0 : completed.has(node.selector))
      const fingerprint = stableId([document, node.selector, title, ...(resource ? [resource] : []), ...(['discover', 'homework'].includes(args.kind) ? [node.text] : [])])
      items.push({ id: (node.index - 1) + ':' + fingerprint, title, kind: args.kind,
        ...(resource ? { resource } : {}),
        status: done ? 'complete' : node.text.replace(/\s+/g, ' ').trim().slice(0, 500),
        url: /^https:\/\//.test(node.attributes.href || '') ? node.attributes.href : '', node })
    }
    const publicItems = items.map(({ node, ...item }) => item)
    if (args.open_id || args.title) {
      const normalized = text => text.replace(/\s+/g, '').normalize('NFKC')
      let matches = items.filter(item => args.open_id ? item.id === args.open_id || item.id.split(':')[1] === args.open_id : normalized(item.title) === normalized(args.title))
      if (!matches.length && args.title && !args.open_id && !options.exact) matches = items.filter(item => normalized(item.title).includes(normalized(args.title)))
      if (options.exact && args.title && (!args.open_id && found.truncated || matches.some(item => normalized(item.title) !== normalized(args.title)))) matches = []
      if (matches.length !== 1) return result('ambiguous', '没有唯一匹配；请按返回的名称和 id 选择。', { items: publicItems, total: found.total })
      let target = matches[0].node
      if (rule.open) {
        if (rule.fixedRows) {
          // Element UI clones the action column. The original row's button is hidden.
          const fixed = yield* query(document, rule.fixedRows, 1, target.index - 1)
          if (fixed.total) {
            const row = fixed.nodes[0]
            if (fixed.total !== found.total || !row?.selector || !row.visible ||
                row.text.replace(/\s+/g, '') !== target.text.replace(/\s+/g, '')) {
              return result('blocked', '固定列和作业正文不一致，请重新读取列表。')
            }
            target = row
          }
        }
        const targets = (yield* nodes(document, child(target, rule.open), 8))
          .filter(node => node.visible && !node.disabled && (!rule.openText || node.text.replace(/\s+/g, '') === rule.openText))
        if (targets.length !== 1) return result('blocked', '未确认条目内唯一可用的“' + rule.openText + '”按钮，不点击其他操作。', { items: publicItems })
        target = targets[0]
      }
      yield* click(document, target)
      return result('opened', '已点击刚读取的唯一条目；请用对应工具核对落地页。', { items: publicItems.filter(item => item.id === matches[0].id) })
    }
    // Count matching leaves, not icons. The host returns the full match count even with limit=1.
    const counts = {}
    if (options.countProgress && rule.completed) {
      const marked = publicItems.filter(item => item.status === 'complete').length
      const total = publicItems.length === found.total ? marked
        : (yield* query(document, rule.rows + ':has(' + rule.completed + ')', 1)).total
      if (total < marked || total > found.total - (publicItems.length - marked)) {
        return result('partial','目录完成标记已变化，请重新核对。')
      }
      counts.chapter_completed = total
    }
    return result('listed', '当前网页列表，未把未读取的分页视为已完成。', { items: publicItems, ...counts,
      total: found.total, next_offset: found.truncated ? (args.offset || 0) + found.nodes.length : -1 })
  }
  // Entry selectors belong to the site repository. Do not interpret arbitrary page text as a command.
  for (const document of all) {
    if (!rule.entry) break
    const entry = yield* one(document, rule.entry, true)
    if (entry) { yield* click(document, entry); return result('navigated', '已打开列表入口，请重新读取列表。') }
  }
  return result('not_found', '当前页面未识别到该列表；请先打开对应学生课程页面。')
}
