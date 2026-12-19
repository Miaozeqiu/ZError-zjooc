import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, access } from 'node:fs/promises'
import { artifact, host, execute } from './runtime-test-host.mjs'
import { login, catalog, questions, chapter } from '../src/runtime/rules.js'
const website = JSON.parse(await readFile(new URL('../skills/zjooc/website.json', import.meta.url)))
const cx = website.id === 'chaoxing'
const space = cx ? 'https://i.chaoxing.com/' : 'https://www.zjooc.cn/'
const loggedHtml = cx ? '<button id="zne_kc_icon">课程</button>' : '<div class="front-header-top"><div class="ta-r"><a>退出</a></div></div>'
const loginUrl = cx ? login.entry : 'https://background.zjooc.cn/gxptLogin'
const loginHtml = cx ? '<input id="phone" type="text"><input id="pwd" type="password"><button id="loginBtn">登录</button><input type="hidden" id="needVcode" value="0">'
  : '<div class="login_box"><input id="login_name" type="text"><input id="password" type="password"><div class="forms code"><input name="captchaCode"><img alt="点击刷新" src="/captcha"></div><button class="dologin">登录</button></div><div id="error_msg"></div>'
const paperUrl = cx ? 'https://mooc1.chaoxing.com/mooc-ans/work/doWork' : 'https://www.zjooc.cn/course/study/sample/homework/do/paper'
function questionHtml(count = 1, completion = false) {
  return (cx ? '<div>' : '<div class="common_look_main">') + Array.from({ length: count }, (_, i) => cx
    ? `<div class="questionLi"><h3 class="mark_name">${i + 1}.（${completion ? '填空' : '单选'}题）合成测试题目 ${i + 1}</h3><input type="hidden" id="answertype${i}" value="${completion ? 2 : 0}">${completion ? '<input type="text"><textarea></textarea>' : '<button class="answerBg"><span class="num_option">A</span><span class="answer_p">选项一</span></button><button class="answerBg"><span class="num_option">B</span><span class="answer_p">选项二</span></button>'}</div>`
    : `<div class="questiono-item"><div class="questiono-header">${i + 1}.（${completion ? '填空' : '单选'}题）合成测试题目 ${i + 1}</div>${completion ? '<div class="blanks_box"><input><textarea></textarea></div>' : '<button class="common_test_option"><input type="radio">选项一</button><button class="common_test_option"><input type="radio">选项二</button>'}</div>`).join('') + '</div>'
}
function paper(count = 1, completion = false) {
  const io = host(questionHtml(count, completion), paperUrl)
  io.onClick = node => {
    if (!node.matches('.answerBg,.common_test_option')) return
    for (const other of node.parentElement.querySelectorAll('.answerBg,.common_test_option')) {
      other.classList.remove('checked'); const input = other.querySelector('input'); if (input) input.checked = false
    }
    node.classList.add('checked'); const input = node.querySelector('input'); if (input) input.checked = true
  }
  return io
}
test('one verified compiled runtime, no legacy artifact or host-side business operation', async () => {
  assert.equal(artifact.apiVersion, 2)
  assert.equal(createHash('sha256').update(artifact.bundle.code).digest('hex'), artifact.bundle.sha256)
  assert(Buffer.byteLength(artifact.bundle.code) < 256 * 1024)
  assert(!/ZErrorSiteScript|op:["'](?:process|lookup|fill_credentials|catalog)["']/.test(artifact.bundle.code))
  await assert.rejects(access(new URL('../dist/script-manifest.json', import.meta.url)))
  await assert.rejects(access(new URL('../site-tools/tools.json', import.meta.url)))
})
test('already logged in returns immediately without requesting credentials', async () => {
  const io = host(loggedHtml, space)
  try {
    assert.equal((await execute('login', {}, io)).loggedIn, true)
    assert(!io.events.some(event => event.op.startsWith('credentials.')))
  } finally { io.close() }
})
test('secure login fills through opaque grants and confirms the resulting page', async () => {
  const io = host(loginHtml, loginUrl)
  io.onClick = node => { if (node.matches(login.submit)) io.navigate(space, loggedHtml) }
  try {
    let result = await execute('login', {}, io)
    if (!cx) {
      assert.equal(result.status, 'captcha'); assert(result.captchaImage.startsWith('data:image/'))
      result = await execute('login', { captcha_id: result.captcha_id, captcha_code: 'ABCDE' }, io)
    }
    assert.equal(result.loggedIn, true)
    assert.equal(io.events.filter(event => event.op === 'credentials.request').length, 1)
    assert(!JSON.stringify(io.receipts).includes('fixture-private-password'))
    assert(!JSON.stringify(io.events).includes('fixture-private-password'))
  } finally { io.close() }
})
test('captcha is bound to the document and pixels; missing pairs never submit', { skip: cx }, async () => {
  const io = host(loginHtml, loginUrl)
  try {
    const first = await execute('login', {}, io)
    io.imageHash = 'b'.repeat(64)
    assert.equal((await execute('login', { captcha_id: first.captcha_id, captcha_code: 'ABCDE' }, io)).status, 'stale')
    assert.equal((await execute('login', { captcha_code: 'ABCDE' }, io)).status, 'invalid_captcha')
    io.imageHash = 'a'.repeat(64); io.reload()
    assert.equal((await execute('login', { captcha_id: first.captcha_id, captcha_code: 'ABCDE' }, io)).status, 'stale')
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})

test('提交后查询遇到跳转时重新观察新文档，不重放提交或凭据', { skip: cx }, async () => {
  const io = host(loginHtml, loginUrl), original = io.execute.bind(io)
  let submitted = false, raced = false
  io.onClick = node => { if (node.matches(login.submit)) submitted = true }
  io.execute = async (op, args) => {
    if (submitted && !raced && op === 'document.query') {
      raced = true; io.navigate(space, loggedHtml)
      return { ok: false, reason: 'document_changed', error: '查询期间文档已更换' }
    }
    return original(op, args)
  }
  try {
    const first = await execute('login', {}, io)
    assert.equal((await execute('login', { captcha_id: first.captcha_id, captcha_code: 'ABCDE' }, io)).loggedIn, true)
    assert(raced)
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
    assert.equal(io.events.filter(event => event.op === 'credentials.request').length, 1)
  } finally { io.close() }
})
test('只读重试有上限，授权错误不会被当作跳转重试', { skip: cx }, async () => {
  for (const reason of ['document_changed', 'permission_denied']) {
    const io = host(loginHtml, loginUrl), original = io.execute.bind(io)
    let queries = 0
    io.execute = async (op, args) => op === 'document.query'
      ? (++queries, { ok: false, reason, error: reason }) : original(op, args)
    try {
      await assert.rejects(execute('login', {}, io), new RegExp(reason))
      assert.equal(queries, reason === 'document_changed' ? 3 : 1)
      assert(!io.events.some(event => event.op.startsWith('credentials.') || event.op === 'document.click'))
    } finally { io.close() }
  }
})

test('登录页依赖未初始化时只刷新一次，表单就绪后才安全填写并读取验证码', { skip: cx }, async () => {
  const pending = '<div class="login_box"><input id="login_name" type="text"><input id="password" v-cloak><button class="dologin">{%loginInfo%}</button></div>'
  const io = host(pending, loginUrl)
  io.onWait = () => { if (io.events.some(event => event.op === 'document.navigate')) io.window.document.body.innerHTML = loginHtml }
  try {
    const first = await execute('login', {}, io)
    assert.equal(first.status, 'captcha')
    assert.equal(io.events.filter(event => event.op === 'document.navigate').length, 1)
    assert(io.events.findIndex(event => event.op === 'credentials.request') > io.events.findIndex(event => event.op === 'document.navigate'))
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})
test('登录页刷新后仍未初始化时明确停止，不向普通文本密码框填写凭据', { skip: cx }, async () => {
  const io = host('<div class="login_box"><input id="password" v-cloak></div>', loginUrl)
  try {
    assert.equal((await execute('login', {}, io)).status, 'page_not_ready')
    assert.equal(io.events.filter(event => event.op === 'document.navigate').length, 1)
    assert(!io.events.some(event => event.op.startsWith('credentials.') || event.op === 'document.click'))
  } finally { io.close() }
})
test('a rejected password opens the replacement form once and does not loop submissions', { skip: cx }, async () => {
  const io = host(loginHtml, loginUrl)
  io.onClick = node => { if (node.matches(login.submit)) io.window.document.querySelector('#error_msg').textContent = '用户名或密码错误' }
  try {
    const first = await execute('login', {}, io)
    const second = await execute('login', { captcha_id: first.captcha_id, captcha_code: 'ABCDE' }, io)
    assert.equal(second.status, 'captcha')
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
    assert.equal(io.events.filter(event => event.op === 'credentials.request' && event.args.replaceRejected).length, 1)
  } finally { io.close() }
})
test('reads a bounded question batch and fills only the unchanged question, preserving conflicts', async () => {
  const io = paper(10)
  try {
    const batch = await execute('read_questions', { limit: 2 }, io)
    assert.equal(batch.questions.length, 2); assert.equal(batch.total, 10); assert.equal(batch.next_offset, 2)
    assert.equal(batch.questions[0].options.length, 2)
    const id = batch.questions[0].id
    assert.equal((await execute('answer_questions', { answers: [{ question_id: id, choices: ['A'] }] }, io)).items[0].status, 'verified')
    const clicks = io.events.filter(event => event.op === 'document.click').length
    assert.equal((await execute('answer_questions', { answers: [{ question_id: id, choices: ['B'] }] }, io)).items[0].status, 'existing_answer_conflict')
    assert.equal(io.events.filter(event => event.op === 'document.click').length, clicks)
    io.window.document.querySelector(cx ? 'h3' : '.questiono-header').textContent = '单选题 changed'
    assert.equal((await execute('answer_questions', { answers: [{ question_id: id, choices: ['A'] }] }, io)).items[0].status, 'stale')
  } finally { io.close() }
})
test('精简题目标识不携带地址，页面重载后同题也不能再写入', async () => {
  const io = paper()
  try {
    const id = (await execute('read_questions', {}, io)).questions[0].id
    assert(id.length < 45 && !id.includes('https'))
    io.reload()
    const result = await execute('answer_questions', { answers: [{question_id:id, choices:['A']}] }, io)
    assert.equal(result.items[0].status, 'stale')
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})
test('completion answers are preflighted as a batch and verified without leaking values', async () => {
  const io = paper(1, true)
  try {
    const initial = await execute('read_questions', {}, io), id = initial.questions[0].id
    assert.equal(initial.questions[0].supported, true)
    assert.equal((await execute('answer_questions', { answers: [{ question_id: id, blanks: ['合成值一', '合成值二'] }] }, io)).items[0].status, 'verified')
    assert((await execute('read_questions', {}, io)).questions[0].blanks.every(blank => blank.filled))
    assert(!JSON.stringify(io.receipts.filter(value => value.nodes)).includes('合成值一'))
    assert.equal((await execute('answer_questions', { answers: [{ question_id: id, blanks: ['不同值', '另一值'] }] }, io)).items[0].status, 'existing_answer_conflict')
  } finally { io.close() }
})
function videoHost() {
  const html = cx ? '<div id="coursetree"><div id="cur1" class="posCatalog_select posCatalog_active"><span class="posCatalog_name">合成小节</span></div></div><div class="video-js"><video></video></div>'
    : '<div class="el-tabs__header"><button role="tab" aria-selected="true" class="is-active">合成视频<span class="icon-shipin"></span></button></div><div class="contain-video"><video></video></div>'
  return host(html, cx ? 'https://mooc1.chaoxing.com/mycourse/studentstudy' : 'https://www.zjooc.cn/course/study/sample/plan/detail/video')
}
test('指定单元切到正确视频，忽略笔记页签并避免重播已完成项目', { skip: cx }, async () => {
  const io = videoHost()
  const header = io.window.document.querySelector('.el-tabs__header')
  header.insertAdjacentHTML('beforeend', '<button role="tab" aria-selected="false">单元（2）<i class="icon-shipin"></i></button>')
  header.insertAdjacentHTML('afterend', '<div class="el-tabs__header"><button role="tab" aria-selected="true">笔记</button></div>')
  io.onClick = node => {
    assert.equal(node, header.lastElementChild)
    header.firstElementChild.setAttribute('aria-selected', 'false')
    header.firstElementChild.classList.remove('is-active')
    node.setAttribute('aria-selected', 'true')
  }
  io.onMediaEnd = () => header.lastElementChild.querySelector('i').classList.add('complete')
  try {
    assert.equal((await execute('study', { read_only: true }, io)).items.length, 2)
    assert.equal((await execute('study', { target_title: '单元(3)' }, io)).status, 'blocked')
    for (let i=0; i<2; i++) {
      const result = await execute('study', { target_title: '单元(2)' }, io)
      assert.equal(result.status, 'unit_complete')
      assert.equal(result.title, '单元（2）')
    }
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
    assert.equal(io.events.filter(event => event.op === 'media.play').length, 1)
    assert.equal((await execute('study', { read_only: true }, io)).complete, false)
  } finally { io.close() }
})
test('结束后页签未刷新时仅接受同课程目录的唯一完成标记', {skip:cx}, async () => {
  for (const mode of ['unique','duplicate','changed','unmarked']) {
    const io = videoHost()
    const root = space+'ucenter/student/course/study/c1/plan'
    io.navigate(root+'/detail/video')
    io.window.document.body.insertAdjacentHTML('beforeend','<header><span class="ico">返回章节列表</span></header>')
    const row = '<div class="el-tree-node__content"><i class="el-tree-node__expand-icon is-leaf"></i><i class="'+(mode==='unmarked'?'':'complete')+'"></i>合成视频</div>'
    io.onClick = () => io.navigate(mode==='changed'?root.replace('c1','c2'):root, mode==='duplicate'?row+row:row)
    try {
      const r = await execute('study',{target_title:'合成视频',current_only:true},io)
      assert.equal(r.status,mode==='unique'?'unit_complete':'awaiting_credit')
      assert.equal(io.events.filter(e=>e.op==='media.play').length,1)
    } finally { io.close() }
  }
})
test('长视频按时长等待，卡住时不耗尽整段视频的等待预算', async () => {
  for (const stalled of [true,false]) {
    const io = videoHost()
    io.state.duration = 1442
    const executeCommand = io.execute.bind(io)
    let waits = 0
    io.execute = (op,args) => {
      if (op !== 'media.wait') return executeCommand(op,args)
      waits++
      if (!stalled) io.state.current = Math.min(io.state.duration,io.state.current + 30)
      const ended = io.state.current >= io.state.duration
      if (ended) io.window.document.querySelector('.icon-shipin').classList.add('complete')
      return {...io.state,ended,event:ended?'ended':'timeout'}
    }
    try {
      const r = await execute('study',{target_title:'合成视频',current_only:true},io)
      assert.equal(r.status,stalled?'stalled':'unit_complete')
      assert.equal(waits,stalled?2:49)
    } finally {io.close()}
  }
})
test('mutes before play and a media ended event alone does not prove chapter completion', async () => {
  const io = videoHost()
  try {
    const result = await execute('study', { current_only: true, video_only: true }, io)
    assert.equal(result.complete, false); assert.equal(result.status, 'awaiting_credit')
    assert(io.events.findIndex(event => event.op === 'media.mute') < io.events.findIndex(event => event.op === 'media.play'))
    assert(io.events.some(event => event.op === 'media.wait'))
  } finally { io.close() }
})
test('observes the actual completion marker after media events', async () => {
  const io = videoHost()
  io.onMediaEnd = () => {
    if (cx) io.window.document.querySelector('.posCatalog_active').insertAdjacentHTML('beforeend', '<i class="icon_Completed"></i>')
    else io.window.document.querySelector('.icon-shipin').classList.add('complete')
  }
  try { assert.equal((await execute('study', { current_only: true }, io)).status, 'chapter_complete') }
  finally { io.close() }
})
test('同名课件与视频按类型区分，内嵌 PDF 不重复滚动、不误报完成', async () => {
  const io = videoHost()
  io.window.document.body.innerHTML = '<div class="plan-detailvideo"><div class="el-tabs__header"><button role="tab" aria-selected="true">单元<i class="iconfont icon-iconset0387"></i></button><button role="tab" aria-selected="false">单元<i class="iconfont icon-shipin complete"></i></button></div><div class="el-tab-pane"><embed type="application/pdf" src="https://a.zjooc.cn/doc.pdf?private=example"></div><button>完成学习</button></div>'
  try {
    const read = await execute('read_document',{read_only:true},io)
    assert.equal(read.status,'document')
    assert(!JSON.stringify(read).includes('private'))
    assert.equal((await execute('study',{target_title:'单元'},io)).status,'blocked')
    assert.equal((await execute('study',{target_title:'单元',target_resource:'video'},io)).status,'unit_complete')
    assert.equal((await execute('read_document',{},io)).status,'reading_unconfirmed')
    io.nativeWheel = true
    const r = await execute('study',{target_title:'单元',target_resource:'document'},io)
    assert.equal(r.status,'document_scrolled')
    assert.equal(r.complete,false)
    assert.equal(io.events.filter(e=>e.op==='document.scroll').length,2)
    assert.equal((await execute('read_document',{page:3},io)).status,'reading_unconfirmed')
    io.pdfPageHint = 3
    assert.equal((await execute('read_document',{read_only:true,page:9},io)).status,'document')
    assert.equal(io.events.filter(e=>e.op==='document.scroll').length,2)
    const next = await execute('read_document',{},io)
    assert.equal(next.status,'document_page_requested')
    assert.equal(next.complete,false)
    assert.match(next.message,/第4页/)
    const exact = await execute('read_document',{page:2},io)
    assert.equal(exact.status,'document_page_requested')
    assert.match(exact.message,/第2页/)
    assert.deepEqual(io.events.filter(e=>e.op==='document.scroll').slice(-2).map(e=>e.args.pdfPage),[4,2])
    assert(!io.events.some(e=>e.op==='document.click'||e.op==='media.play'))
  } finally {io.close()}
})
test('已完成的静态资料无需翻页，不能把带视频的页签当作静态资料', async () => {
  const io = videoHost()
  try {
    io.window.document.querySelector('.icon-shipin').classList.add('complete')
    assert.equal((await execute('read_document',{read_only:true},io)).status,'not_found')
    io.window.document.querySelector('video').remove()
    assert.equal((await execute('read_document',{read_only:true},io)).status,'unit_complete')
    assert(!io.events.some(e=>e.op==='document.click'))
  } finally { io.close() }
})
test('read-only chapter inspection never starts media or moves a tab', async () => {
  const io = videoHost()
  try {
    await execute('study', { read_only: true }, io)
    assert(!io.events.some(event => /^media\.(play|mute|wait)$|document\.(click|fill|scroll|select)/.test(event.op)))
  } finally { io.close() }
})
test('ambiguous catalog titles do not click and opening uses a freshly observed id', async () => {
  const rows = cx ? '<ul id="courselistArea"><li><h3>合成课程</h3></li><li><h3>合成课程</h3></li></ul>'
    : '<div class="el-tree-node is-expanded"><div class="el-tree-node__content"><span class="el-tree-node__expand-icon is-leaf"></span><div><span>合成课程</span></div></div></div>'.repeat(2)
  const kind = cx ? 'courses' : 'chapters', io = host(rows, space)
  try {
    const listed = await execute('catalog', { kind, title: '合成课程' }, io)
    assert.equal(listed.status, 'ambiguous'); assert.equal(listed.items.length, 2)
    assert(!io.events.some(event => event.op === 'document.click'))
    assert.equal((await execute('catalog', { kind, open_id: listed.items[1].id }, io)).status, 'opened')
  } finally { io.close() }
})

const courseListUrl = 'https://www.zjooc.cn/ucenter/student/course/build/list'
test('真实目录结构只返回学习叶子，支持超过四十项的分页且不点击目录', { skip: cx }, async () => {
  const leaves = Array.from({ length: 42 }, (_, i) => `<div class="el-tree-node is-expanded"><div class="el-tree-node__content"><span class="el-tree-node__expand-icon is-leaf"></span><div><span><i class="iconfont ${i === 41 ? 'complete' : ''}"></i>学习单元${i + 1}</span></div></div><div class="el-tree-node__children"></div></div>`).join('')
  const io = host('<div class="el-tree"><div class="el-tree-node is-expanded"><div class="el-tree-node__content"><span class="el-tree-node__expand-icon"></span><div><span>第一章</span></div></div><div class="el-tree-node__children">' + leaves + '</div></div></div>', space)
  try {
    const first = await execute('catalog', { kind: 'chapters' }, io)
    assert.equal(first.status, 'listed'); assert.equal(first.total, 42)
    assert.equal(first.items.length, 40); assert.equal(first.next_offset, 40)
    assert.equal(first.items[0].title, '学习单元1')
    assert.equal(io.events.filter(event => event.op === 'document.query').length, 2)
    const last = await execute('catalog', { kind: 'chapters', offset: first.next_offset }, io)
    assert.equal(last.items.length, 2); assert.equal(last.next_offset, -1)
    assert.equal(last.items[1].status, 'complete')
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})
function courseCard(title, disabled = false) {
  return `<div class="list-item01"><div class="list_fr ml20"><div class="clearfix first"><h6 class="fl mt5 of_eno">${title}</h6></div><div class="clearfix mt15 three"><button class="el-button el-button--primary" ${disabled ? 'disabled' : ''}><span>进入学习</span></button><button class="el-button el-button--primary">申请证书</button><button class="el-button el-button--danger">退出课程</button></div></div></div>`
}
test('课程规则读取真实卡片结构并仅打开唯一课程的进入学习按钮', { skip: cx }, async () => {
  const io = host('<div class="main_list">' + courseCard('合成课程甲') + courseCard('合成课程乙') + '</div>', courseListUrl)
  const clicked = []
  io.onClick = node => clicked.push(node.textContent)
  try {
    const listed = await execute('catalog', { kind: 'courses' }, io)
    assert.equal(listed.status, 'listed')
    assert.deepEqual(listed.items.map(item => item.title), ['合成课程甲', '合成课程乙'])
    const opened = await execute('catalog', { kind: 'courses', open_id: listed.items[1].id }, io)
    assert.equal(opened.status, 'opened')
    assert.deepEqual(clicked, ['进入学习'])
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
  } finally { io.close() }
})
test('批量读取课程并按跨页 id 只复核目标，换序后不回退到标题点击', { skip: cx }, async () => {
  const cards = Array.from({ length: 42 }, (_, index) => courseCard('课程' + index))
  const io = host('<div class="main_list">' + cards.join('') + '</div>', courseListUrl)
  const queries = () => io.events.filter(event => event.op === 'document.query')
  try {
    const first = await execute('catalog', { kind: 'courses' }, io)
    assert.equal(first.items[39].title, '课程39')
    assert.equal(queries().length, 2)
    const last = await execute('catalog', { kind: 'courses', offset: first.next_offset }, io)
    const open_id = last.items[1].id
    io.events.length = 0
    assert.equal((await execute('catalog', { kind: 'courses', open_id }, io)).status, 'opened')
    assert.equal(queries().length, 3)
    assert.equal(queries()[0].args.limit, 1)
    const list = io.window.document.querySelector('.main_list')
    list.prepend(list.lastElementChild)
    assert.equal((await execute('catalog', { kind: 'courses', open_id, title: '课程40' }, io)).status, 'ambiguous')
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
  } finally { io.close() }
})
test('课程重名、按钮禁用或不在学生列表时不误点击退出课程、证书或分页', { skip: cx }, async () => {
  for (const { cards, url, expected } of [
    { cards: courseCard('合成课程') + courseCard('合成课程'), url: courseListUrl, expected: 'ambiguous' },
    { cards: courseCard('合成课程', true), url: courseListUrl, expected: 'blocked' },
    { cards: courseCard('合成课程'), url: 'https://www.zjooc.cn/admin/course', expected: 'not_found' },
  ]) {
    const io = host('<div class="main_list">' + cards + '</div>', url)
    try {
      assert.equal((await execute('catalog', { kind: 'courses', title: '合成课程' }, io)).status, expected)
      assert(!io.events.some(event => event.op === 'document.click'))
    } finally { io.close() }
  }
})
test('工具清单只声明已经存在的列表规则和已适配的讨论能力', { skip: cx }, () => {
  const spec = artifact.tools.find(tool => tool.name === 'catalog')
  assert.deepEqual(spec.parameters.properties.kind.enum, Object.keys(catalog).filter(kind => catalog[kind]))
  assert.deepEqual(spec.parameters.properties.kind.enum, ['overview', 'discover', 'course_info', 'courses', 'homework', 'chapters'])
  assert(!artifact.tools.some(tool => tool.name === 'discussion'))
})
test('公开目录仅打开课程详情，详情只读且不会点击参加按钮', { skip: cx }, async () => {
  const io = host('<div class="course-list-content"><div class="front-mainss"><ul><li><a><div class="status"><p><span title="公开课">公...</span></p>正在开课</div></a></li></ul></div></div>', space + 'course')
  try {
    const list = await execute('catalog', { kind: 'discover' }, io)
    assert.equal(list.items[0].title, '公开课')
    assert.equal((await execute('catalog', { kind: 'courses' }, io)).status, 'not_found')
    assert.equal((await execute('catalog', { kind: 'discover', open_id: list.items[0].id }, io)).status, 'opened')
    io.navigate(space + 'course/example?from=search', '<div class="course-detail"><div class="detail-base-info"><div class="right"><h5>公开课</h5><div class="course-summary"><div class="item">开课状态：正在开课</div></div><button class="btn-operation">立即参加</button></div></div></div>')
    const info = await execute('catalog', { kind: 'course_info' }, io)
    assert.equal(info.items[0].url, space + 'course/example')
    assert.match(info.items[0].status, /正在开课.*立即参加/)
    assert.equal((await execute('catalog', { kind: 'course_info', open_id: info.items[0].id }, io)).status, 'blocked')
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
  } finally { io.close() }
})
test('课程概览只进准确课程，跨页查找未标记单元，汇总作业但不进入作业', { skip: cx }, async () => {
  const root = space + 'ucenter/student/course/study/c1/'
  const io = host('<div class="main_list">' + courseCard('示例课') + courseCard('示例课二') + '</div>', courseListUrl)
  const menus = '<ul class="course_nav"><li class="el-menu-item">章节内容</li><li class="el-menu-item">作业</li></ul>'
  const leaves = Array.from({length:41}, (_,i) => '<div class="el-tree-node__content"><i class="el-tree-node__expand-icon is-leaf"></i><i class="' + (i<40?'complete':'') + '"></i>单元' + (i+1) + '</div>').join('')
  const hw = '<div class="el-table__body-wrapper"><table class="el-table__body"><tbody><tr class="el-table__row"><td><div class="cell">作业甲</div></td><td><div class="cell"><button class="el-button">去作业</button></div></td></tr></tbody></table></div>'
  const clicks = []
  io.onClick = node => {
    const label = node.textContent
    clicks.push(label)
    if (label === '进入学习') io.navigate(root+'notice',menus)
    if (label === '章节内容') io.navigate(root+'plan',menus+leaves)
    if (label === '作业') io.navigate(root+'homework',menus+hw)
  }
  try {
    assert.equal((await execute('catalog',{kind:'overview',title:'示例'},io)).status,'ambiguous')
    const overview = await execute('catalog',{kind:'overview',title:'示例课'},io)
    assert.equal(overview.status,'overview')
    assert.equal(overview.chapter_total,41)
    assert.equal(overview.chapter_completed,40)
    assert.equal(overview.chapters_checked,41)
    assert.equal(overview.first_unmarked.title,'单元41')
    assert.equal(overview.homework_total,1)
    assert.match(overview.message,/“实验报告”0项、“作业”1项、其他0项/)
    assert.equal(overview.items[0].status,'去作业')
    assert.deepEqual(clicks,['进入学习','章节内容','作业'])
    io.navigate(root+'plan',menus+leaves.replace('class="complete"', 'class="iconfont"').replace('class=""','class="complete"'))
    const partial = await execute('catalog',{kind:'overview'},io)
    assert.equal(partial.chapters_checked,40)
    assert.equal(partial.chapter_completed,40)
    assert.equal(partial.first_unmarked.title,'单元1')
    io.navigate(root+'plan',menus+leaves.replace('class=""','class="complete"'))
    const done = await execute('catalog',{kind:'overview'},io)
    assert.equal(done.chapters_checked,40)
    assert.equal(done.chapter_completed,41)
    assert.equal(done.first_unmarked,undefined)
  } finally { io.close() }
})
test('只在作业页有明确空表提示且没有加载遮罩时报告零项', async () => {
  const io = host('<div class="el-table__body-wrapper"><div class="el-table__empty-text">暂无数据</div></div><div class="el-loading-mask"></div>', space+'ucenter/student/course/study/c1/homework')
  try {
    const list = () => execute('catalog',{kind:'homework'},io)
    assert.equal((await list()).status,'not_found')
    io.window.document.querySelector('.el-loading-mask').remove()
    assert.equal((await list()).total,0)
    io.window.document.querySelector('.el-table__empty-text').remove()
    assert.equal((await list()).status,'not_found')
  } finally { io.close() }
})
test('课程公告自动切换作业列表，仅点击目标行去作业，保留已交作业', async () => {
  const root = space + 'ucenter/student/course/study/c1/'
  const io = host('<ul class="course_nav"><li class="el-menu-item">作业</li><li class="el-menu-item">考试</li></ul>', root+'notice')
  const row = (title, action) => '<tr class="el-table__row"><td><div class="cell">'+title+'</div></td><td><div class="cell"><button class="el-button">'+action+'</button></div></td></tr>'
  const html = '<div class="el-table__body-wrapper"><table class="el-table__body"><tbody>'+row('第一份','去作业')+row('第二份','撤回重做')+'</tbody></table></div>'
  const clicks = []
  io.onClick = node => {
    clicks.push(node.textContent)
    if (node.textContent === '作业') io.navigate(root+'homework', html)
  }
  try {
    const list = await execute('catalog', { kind: 'homework' }, io)
    assert.deepEqual(list.items.map(i => i.title), ['第一份', '第二份'])
    assert.equal((await execute('catalog', { kind: 'homework', open_id: list.items[1].id }, io)).status, 'blocked')
    assert.equal((await execute('catalog', { kind: 'homework', open_id: list.items[0].id }, io)).status, 'opened')
    io.window.document.querySelector('button').textContent = '已提交'
    assert.equal((await execute('catalog', { kind: 'homework', open_id: list.items[0].id }, io)).status, 'ambiguous')
    assert.deepEqual(clicks, ['作业','去作业'])
  } finally { io.close() }
})
test('固定列必须逐行对应，点击可见副本一次，错行和重复项都拒绝', async () => {
  const table = name => '<table class="el-table__body"><tbody><tr class="el-table__row"><td><div class="cell">'+name+'</div></td><td><div class="cell"><button class="el-button">去作业</button></div></td></tr></tbody></table>'
  const io = host('<div class="el-table__body-wrapper">'+table('作业甲')+'</div><div class="el-table__fixed-right">'+table('作业乙')+'</div>', space+'ucenter/student/course/study/abc/homework')
  try {
    const list = await execute('catalog', { kind:'homework' }, io)
    assert.equal(list.total, 1)
    const open = () => execute('catalog', { kind:'homework', open_id:list.items[0].id }, io)
    assert.equal((await open()).status, 'blocked')
    const fixed = io.window.document.querySelector('.el-table__fixed-right')
    fixed.innerHTML = table('作业甲')+table('作业甲')
    assert.equal((await open()).status, 'blocked')
    fixed.innerHTML = table('作业甲')
    io.onClick = button => assert.equal(button.closest('.el-table__fixed-right'), fixed)
    assert.equal((await open()).status, 'opened')
    assert.equal(io.events.filter(e=>e.op==='document.click').length,1)
  } finally { io.close() }
})
test('课程菜单只允许切到同一门课，错课后不读也不重放', async () => {
  const io = host('<div class="course_nav"><li class="el-menu-item">章节内容</li></div>', space + 'ucenter/student/course/study/a/notice')
  io.onClick = () => io.navigate(space + 'ucenter/student/course/study/b/plan', '<div class="el-tree-node__content"><i class="el-tree-node__expand-icon is-leaf"></i>其他课</div>')
  try {
    assert.equal((await execute('catalog', { kind: 'chapters' }, io)).status, 'blocked')
    assert.equal(io.events.filter(e=>e.op==='document.click').length,1)
  } finally { io.close() }
})
test('read-only inspection of a completed chapter also cannot navigate', async () => {
  const io = videoHost()
  if (cx) io.window.document.querySelector('.posCatalog_active').insertAdjacentHTML('beforeend', '<i class="icon_Completed"></i>')
  else io.window.document.querySelector('.icon-shipin').classList.add('complete')
  try {
    assert.equal((await execute('study', { read_only: true }, io)).complete, true)
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})
test('one completed video tab cannot complete another unfinished tab', { skip: cx }, async () => {
  const io = videoHost()
  io.window.document.querySelector('.icon-shipin').classList.add('complete')
  io.window.document.querySelector('.el-tabs__header').insertAdjacentHTML('beforeend', '<button role="tab" aria-selected="false"><span class="icon-shipin"></span>未完成页签</button>')
  try {
    assert.equal((await execute('study', { read_only: true }, io)).complete, false)
    io.window.document.querySelector('[aria-selected="false"] .icon-shipin').classList.add('complete')
    assert.equal((await execute('study', { read_only: true }, io)).complete, true)
  }
  finally { io.close() }
})
test('播放后已跳到另一单元，不采信新单元的完成标记', { skip: cx }, async () => {
  const io = videoHost()
  io.onMediaEnd = () => {
    io.navigate('https://www.zjooc.cn/course/study/sample/plan/detail/another')
    io.window.document.querySelector('.icon-shipin').classList.add('complete')
  }
  try {
    const result = await execute('study', { current_only: true }, io)
    assert.equal(result.complete, false)
    assert.equal(result.status, 'media_interrupted')
  } finally { io.close() }
})
test('discussion publishing is targeted, preserves drafts, and never replays an uncertain post', { skip: !cx }, async () => {
  const html = '<div id="subPageMain"><div class="topicDetail_detail"><h3 class="topicDetail_title">合成讨论</h3><div class="topicDetail_main"><div class="richText">如何设计可靠的软件？</div></div></div><div class="topicDetail_replyWrap"><div class="topicDetail_replyList"><div class="topicDetail_replyItem"><div class="topicReply_right"><div class="replyContent">合成匿名样本</div></div></div></div></div><div class="topicDetail_editContainer"><div class="replyEdit"><div class="textareawrap"><textarea></textarea></div></div><div class="replyEditBtnGroup"><button class="addReply">发送</button></div></div></div>'
  const io = host(html, 'https://mooc1.chaoxing.com/bbs/topicDetail')
  try {
    const first = await execute('discussion', {}, io), args = { discussion_id: first.discussion_id, reply: '合成测试回复' }
    assert.equal(first.replies.length, 1)
    io.window.document.querySelector('textarea').value = '用户已有草稿'
    assert.equal((await execute('discussion', args, io)).status, 'draft_conflict')
    io.window.document.querySelector('textarea').value = ''
    assert.equal((await execute('discussion', args, io)).workflowPending, true)
    const clicks = io.events.filter(event => event.op === 'document.click').length
    assert.equal((await execute('discussion', args, io, { state: io.checkpoint })).status, 'reply_unconfirmed')
    assert.equal(io.events.filter(event => event.op === 'document.click').length, clicks)
  } finally { io.close() }
})
test('continues from a completed section to the next freshly observed leaf', async () => {
  const io = videoHost()
  const doc = io.window.document
  if (cx) {
    doc.querySelector('.posCatalog_active').insertAdjacentHTML('beforeend', '<i class="icon_Completed"></i>')
    doc.querySelector('#coursetree').insertAdjacentHTML('beforeend', '<div id="cur2" class="posCatalog_select"><span>合成下一节</span></div>')
  } else {
    doc.querySelector('.icon-shipin').classList.add('complete')
    doc.body.insertAdjacentHTML('beforeend', '<div class="el-tree-node is-expanded is-current"><div class="el-tree-node__content"><span class="el-tree-node__expand-icon is-leaf"></span><span class="complete">第一节</span></div></div><div class="el-tree-node is-expanded"><div class="el-tree-node__content"><span class="el-tree-node__expand-icon is-leaf"></span>第二节</div></div>')
  }
  io.onClick = () => {
    if (cx) { doc.querySelector('.posCatalog_active').classList.remove('posCatalog_active'); doc.querySelector('#cur2').classList.add('posCatalog_active') }
    else { doc.querySelector('.is-current').classList.remove('is-current'); doc.querySelectorAll('.el-tree-node')[1].classList.add('is-current'); doc.querySelector('.icon-shipin').classList.remove('complete') }
    io.state.ended = true
  }
  try {
    await execute('study', { video_only: true }, io)
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 1)
  } finally { io.close() }
})

test('hidden question rows are not read into the model batch', async () => {
  const io = paper(2)
  io.window.document.querySelector(cx ? '.questionLi' : '.questiono-item').hidden = true
  try {
    const result = await execute('read_questions', {}, io)
    assert.equal(result.questions.length, 1)
    assert.equal(result.questions[0].number, 2)
  } finally { io.close() }
})
test('a truncated tab list cannot prove the whole section complete', { skip: cx }, async () => {
  const io = videoHost(), doc = io.window.document
  doc.querySelector('.icon-shipin').classList.add('complete')
  doc.querySelector('.el-tabs__header').insertAdjacentHTML('beforeend', '<button role="tab"><span class="complete"></span></button>'.repeat(40))
  try { assert.equal((await execute('study', { read_only: true }, io)).complete, false) }
  finally { io.close() }
})
test('单题页识别作业名和题号，后台不读答案，列表误调用不再跳转', {skip:cx}, async () => {
  const io = host('<div class="top_title"><p>合成作业</p></div><div class="left_container"><div class="question_title"><p>2.</p></div><div class="question_content"><div class="question_title"><span>合成填空题</span></div><div class="blanks_box"><input value="不应出现在状态中"></div></div></div><ul class="index_box"><li>1</li><li>2</li><li>3</li></ul>',space+'ucenter/student/course/study/c1/singleQuestion/do/h1?from=internal')
  try {
    await execute('sync_review',{},io)
    const context = io.events.find(event=>event.op==='context.publish').args.json
    assert.match(context,/合成作业 第2题/)
    assert(!context.includes('internal') && !context.includes('不应出现在状态中'))
    assert(!io.events.some(e=>e.op==='document.value'||e.op.startsWith('service.')))
    const current = await execute('catalog',{kind:'homework'},io)
    assert.equal(current.status,'assignment')
    assert.equal(current.current_number,2)
    const q = await execute('read_questions',{},io)
    assert.deepEqual([q.single_page,q.current_number,q.total,q.next_offset],[true,2,3,-1])
    assert(!io.events.some(e=>e.op==='document.click'))
  } finally { io.close() }
})
test('automatic answering queries the bank and publishes actual progress without a model round trip', async () => {
  const io = paper(6)
  io.bankRows = [{ id: 7, answer: '选项一' }]
  try {
    const done = await execute('auto_answer', { limit: 2, use_model: false }, io)
    assert.equal(done.items.length, 2)
    assert(done.items.every(item => item.status === 'verified' && item.source === 'bank'))
    assert.deepEqual(done.items.map(item => item.actual.choices), [['A'], ['A']])
    assert.deepEqual(io.events.filter(e=>e.op==='service.session').map(e=>e.args.interactive), [false])
    assert(io.publications.some(update => update.phase === 'read' && update.questions.length === 2))
    assert(io.publications.some(update => update.phase === 'result' && update.questions[0].actual.choices[0] === 'A'))
    assert(!io.events.some(event => event.op === 'model.generate'))
  } finally { io.close() }
})
test('四题批量答题保留逐题写前核对和写后回读，每题只点击一次', { skip: cx }, async () => {
  const io = paper(4)
  for (const row of io.window.document.querySelectorAll('.questiono-item')) {
    row.insertAdjacentHTML('beforeend', '<button class="common_test_option"><input type="radio"><p>选项三</p></button><button class="common_test_option"><input type="radio"><p>选项四</p></button>')
  }
  io.bankRows = [{ id: 7, answer: '选项三' }]
  try {
    const done = await execute('auto_answer', { limit: 4, use_model: false }, io)
    assert.deepEqual(done.items.map(item => item.status), Array(4).fill('verified'))
    assert.equal(io.events.filter(event => event.op === 'document.click').length, 4)
    assert(io.events.filter(event => event.op === 'document.query').length <= 120)
    assert.deepEqual(io.publications.filter(item => item.phase === 'result').map(item => item.questions[0].actual.choices), Array(4).fill(['C']))
  } finally { io.close() }
})
test('model fallback receives only unresolved questions in the current batch', async () => {
  const io = paper(10)
  io.modelResponse = args => JSON.stringify(JSON.parse(args.prompt).map(question => ({ id: question.id, answer: ['B'] })))
  try {
    const done = await execute('auto_answer', { limit: 2 }, io)
    assert(done.items.every(item => item.status === 'verified' && item.source === 'model'))
    const [request] = io.events.filter(event => event.op === 'model.generate')
    assert.equal(request.args.role, 'agent')
    assert.equal(request.args.disableThinking, true)
    assert.deepEqual(JSON.parse(request.args.prompt).map(row => row.id), ['q1','q2'])
    assert(!request.args.prompt.includes('https://'))
    assert(!request.args.prompt.includes('合成测试题目 3'))
  } finally { io.close() }
})
test('server answers are matched by option content after reordering', { skip: cx }, async () => {
  const io = paper()
  io.onService = args => ({ status: 200, data: { data: { id: 'paper', courseId: 'sample', paperSubjectList: [{ subjectName: '合成测试题目 1', subjectType: 1,
    rightAnswer: 'B', subjectOptions: [{ optionHead: 'A', optionContent: '选项二' }, { optionHead: 'B', optionContent: '选项一' }] }] } } })
  try {
    const done = await execute('auto_answer', { use_model: false }, io)
    assert.equal(done.items[0].source, 'server'); assert.equal(done.items[0].status, 'verified')
    assert(io.window.document.querySelector('.common_test_option').classList.contains('checked'))
    assert(!io.events.some(event => event.op === 'knowledge.search'))
  } finally { io.close() }
})
test('cancelled bank login or account changes never continue filling', { skip: cx }, async () => {
  const io = paper(); io.authenticated = false
  try {
    await assert.rejects(execute('auto_answer', {}, io), /login_cancelled/)
    assert.deepEqual(io.events.filter(e=>e.op==='service.session').map(e=>e.args.interactive), [false,true])
    assert(!io.events.some(event => event.op === 'document.click' || event.op === 'knowledge.search' || event.op === 'model.generate'))
  } finally { io.close() }
})
test('complete official review is uploaded automatically and is not duplicated', { skip: cx }, async () => {
  const html = '<div class="common_look_title"><h6>合成解析试卷</h6></div><div class="common_look_main"><div class="el-col">共 1 题</div><div class="questiono-item"><div class="questiono-header"><b>1</b><h6><span class="processing_img">合成题干</span></h6>单选题</div><button class="common_test_option"><input type="radio" value="A"><p>选项一</p></button><button class="common_test_option"><input type="radio" value="B"><p>选项二</p></button><span class="common_test_correct">正确答案</span><span class="common_test_html">A</span></div></div>'
  const io = host(html, 'https://www.zjooc.cn/course/study/sample/homework/result/paper')
  const uploads = []
  io.onService = (args, payload) => {
    if (args.method === 'POST') { uploads.push(payload); return { status: 200, data: { ok: true } } }
    return { status: 200, data: { has_original_json: uploads.length > 0 } }
  }
  try {
    assert.equal((await execute('sync_review', {}, io)).status, 'synced')
    assert.equal(uploads.length, 1); assert.equal(uploads[0].data.paperSubjectList.length, 1)
    assert.equal(uploads[0].data.paperSubjectList[0].rightAnswer, 'A')
    assert.equal((await execute('sync_review', {}, io)).status, 'synced')
    assert.equal(uploads.length, 1)
    assert(!io.events.some(event => event.op === 'model.generate' || event.op === 'document.click'))
  } finally { io.close() }
})
test('partial review cannot occupy the server slot for a complete paper', { skip: cx }, async () => {
  const io = host('<div class="common_look_title"><h6>未完整加载</h6></div><div class="common_look_main"><div class="el-col">共 2 题</div><div class="questiono-item"><div class="questiono-header">单选题 合成题</div></div></div>', 'https://www.zjooc.cn/course/study/sample/homework/result/paper')
  try {
    assert.equal((await execute('sync_review', {}, io)).status, 'loading')
    assert(!io.events.some(event => event.op === 'service.request'))
  } finally { io.close() }
})

test('displayed question ranges are isolated and duplicate displayed numbers cannot authorize writes', async () => {
  const io = paper(3); io.bankRows = [{ answer: '选项一' }]
  try {
    const done = await execute('auto_answer', { question_range: { start: 2, end: 2 }, use_model: false }, io)
    assert.equal(done.items.length, 1); assert.equal(done.items[0].status, 'verified')
    const read = await execute('read_questions', {}, io)
    assert.deepEqual(read.questions.map(question => question.actual.choices), [[], ['A'], []])
    const heading = io.window.document.querySelectorAll(cx ? '.mark_name' : '.questiono-header')[2]
    heading.textContent = heading.textContent.replace('3.', '2.')
    assert.equal((await execute('auto_answer', { question_range: { start: 2, end: 2 } }, io)).status, 'ambiguous_range')
  } finally { io.close() }
})
test('long option text and unbounded control lists require review instead of matching truncated text', async () => {
  const io = paper()
  io.window.document.querySelector(cx ? '.answer_p' : '.common_test_option').textContent = '长'.repeat(500)
  try { assert.equal((await execute('read_questions', {}, io)).questions[0].supported, false) }
  finally { io.close() }
})
test('changed questions during inference and conflicting bank hits do not authorize a click', async () => {
  const io = paper(); io.bankRows = [{ answer: '选项一' }, { answer: '选项二' }]
  try {
    const conflict = await execute('auto_answer', { use_model: false }, io)
    assert.equal(conflict.items[0].status, 'no_match')
    io.modelResponse = args => {
      const data = JSON.parse(args.prompt)
      io.window.document.querySelector(cx ? '.mark_name' : '.questiono-header').textContent = '另一道题'
      return JSON.stringify([{ id: data[0].id, answer: ['A'] }])
    }
    assert.equal((await execute('auto_answer', {}, io)).status, 'stale')
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})
test('forbidden server responses stop before local or model fallback', { skip: cx }, async () => {
  const io = paper(); io.onService = () => ({ status: 403, data: { error: 'denied' } })
  try {
    assert.equal((await execute('auto_answer', {}, io)).status, 'access_denied')
    assert(!io.events.some(event => ['document.click','knowledge.search','model.generate'].includes(event.op)))
  } finally { io.close() }
})
test('duplicate server subjects are ambiguous even when one answer looks usable', { skip: cx }, async () => {
  const io = paper()
  const subject = { subjectName: '合成测试题目 1', subjectType: 1, rightAnswer: 'A', subjectOptions: [{ optionHead: 'A', optionContent: '选项一' }, { optionHead: 'B', optionContent: '选项二' }] }
  io.onService = () => ({ status: 200, data: { data: { id: 'paper', courseId: 'sample', paperSubjectList: [subject, { ...subject, rightAnswer: 'B' }] } } })
  try {
    assert.equal((await execute('auto_answer', { use_model: false }, io)).items[0].status, 'no_match')
    assert(!io.events.some(event => event.op === 'document.click'))
  } finally { io.close() }
})
