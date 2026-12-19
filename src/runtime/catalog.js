import { child, documents, nodes, query, one, click, pause, stableId, result, urlParts } from './host.js'
import { catalog } from './rules.js'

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

export function* catalogFlow(args) {
  const rule = catalog[args.kind]
  if (!rule) return result('unsupported', '该类型没有仓库规则。')
  const inScope = document => {
    const location = urlParts(document.url)
    return (!rule.host || location.host === rule.host) && (!rule.path || new RegExp(rule.path).test(location.path))
  }
  if (rule.inspectOnly && (args.open_id || args.title || args.next_page)) {
    return result('blocked', '课程详情只读，不点击参加、联系、支付或其他按钮。')
  }
  let all = (yield* documents()).filter(inScope)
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
    if (!found.nodes.length) continue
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
    const completed = rule.completed && !indexed ? yield* completedRows(document, rule, offset + found.nodes.length) : null
    const items = []
    for (const node of found.nodes) {
      if (!node.selector) continue
      const title = (titles?.get(node.selector) || node.attributes.title || node.text).replace(/\s+/g, ' ').trim().slice(0, 320)
      if (args.kind === 'discover' && !titles?.get(node.selector)?.trim()) continue
      const done = rule.completed && (indexed ? (yield* nodes(document, child(node, rule.completed), 1)).length > 0 : completed.has(node.selector))
      const fingerprint = stableId([document, node.selector, title])
      items.push({ id: (node.index - 1) + ':' + fingerprint, title, kind: args.kind,
        status: done ? 'complete' : node.text.replace(/\s+/g, ' ').trim().slice(0, 500),
        url: /^https:\/\//.test(node.attributes.href || '') ? node.attributes.href : '', node })
    }
    const publicItems = items.map(({ node, ...item }) => item)
    if (args.open_id || args.title) {
      const normalized = text => text.replace(/\s+/g, '').normalize('NFKC')
      let matches = items.filter(item => args.open_id ? item.id === args.open_id || item.id.split(':')[1] === args.open_id : normalized(item.title) === normalized(args.title))
      if (!matches.length && args.title && !args.open_id) matches = items.filter(item => normalized(item.title).includes(normalized(args.title)))
      if (matches.length !== 1) return result('ambiguous', '没有唯一匹配；请按返回的名称和 id 选择。', { items: publicItems, total: found.total })
      let target = matches[0].node
      if (rule.open) {
        const targets = (yield* nodes(document, child(target, rule.open), 8))
          .filter(node => node.visible && !node.disabled && (!rule.openText || node.text.replace(/\s+/g, '') === rule.openText))
        if (targets.length !== 1) return result('blocked', '未确认卡片内唯一可用的进入学习按钮，不点击其他操作。', { items: publicItems })
        target = targets[0]
      }
      yield* click(document, target)
      return result('opened', '已点击刚读取的唯一条目；请用对应工具核对落地页。', { items: publicItems.filter(item => item.id === matches[0].id) })
    }
    return result('listed', '当前网页列表，未把未读取的分页视为已完成。', { items: publicItems,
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
