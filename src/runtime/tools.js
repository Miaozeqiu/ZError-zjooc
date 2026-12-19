import { catalog, discussion } from './rules.js'
const text = { type: 'string' }, flag = { type: 'boolean' }
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum })
const array = (items, maxItems) => ({ type: 'array', items, maxItems })
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const actual = object({ choices: array(text, 16), blanks: array(text, 16) })
const item = object({ number: integer(1,10000), actual, resource: text, source: text, id: text, title: text, kind: text, status: text, url: text }, ['id', 'title', 'kind', 'status', 'url'])
const question = object({ actual, order: integer(1, 10000), subject_type: integer(0, 20), id: text, number: integer(1, 10000), stem: text, type: text, supported: flag, visual: flag,
  options: array(object({ key: text, text, selected: flag }, ['key', 'text', 'selected']), 16),
  blanks: array(object({ index: integer(1, 16), filled: flag }, ['index', 'filled']), 16), reviewAnswer: text,
}, ['id', 'number', 'stem', 'type', 'supported', 'visual', 'options', 'blanks', 'reviewAnswer'])
const result = object({ status: text, message: text, loggedIn: flag, captchaImage: text, captcha_id: text,
  single_page: flag, current_number: integer(1,10000),
  chapter_total: integer(0,1000000), chapter_completed: integer(0,1000000), chapters_checked: integer(0,1000000), first_unmarked: item, homework_total: integer(0,1000000),
  items: array(item, 40), questions: array(question, 8), total: integer(0, 1000000), next_offset: integer(-1, 10000),
  assignment_id: text, title: text, retryAfterMs: integer(0, 30000), complete: flag, workflowPending: flag, topic: text, discussion_id: text, replies: array(text, 6),
}, ['status', 'message'])
const read = ['document.list', 'document.query', 'document.value'], wait = ['browser.wait'], click = ['document.click']
const tool = (name, description, properties, required, commands) => ({ name, description, parameters: object(properties, required), result, commands: [...new Set(commands)] })
const range = object({ start: integer(1,10000), end: integer(1,10000) }, ['start','end'])
const service = ['service.session','service.check','service.request','service.read','state.read','state.write','payload.from_state']
export const tools = [
  tool('auto_answer', '作答页首选，直接读取、查题库或模型作答并填写回读。限定题号传 question_range，单题页不切题。verified 的 actual 即网页实填，不再读题。不覆盖已有答案，不保存或交卷。题库未登录时请求登录。多题页续批保持 assignment_id 并传 next_offset。',
    { question_range: range, offset: integer(0,10000), limit: integer(1,4), assignment_id: text, use_model: flag }, [], [...read, ...click, ...service, 'document.fill','document.compare','knowledge.search','model.generate','questions.publish']),
  tool('sync_review', '后台同步当前页面位置。只在完整解析页核实题数、课程和试卷身份后同步官方答案。不弹登录、不调用模型，服务器已有副本时不重复上传。',
    {}, [], [...read, ...service, 'document.compare','context.publish']),
  tool('login', '登录当前站点。凭据由宿主在聊天表单中收集并安全填写，模型不可读取。返回 captcha 时识别附图，以相同 captcha_id 和 captcha_code 再调用；验证码或密码错误按实际网页分别处理。只有 loggedIn=true 表示已确认登录。',
    { captcha_id: text, captcha_code: text, replace_credentials: flag }, [], [...read, ...wait, ...click, 'document.navigate', 'document.image', 'document.fill', 'credentials.request', 'credentials.fill']),
  tool('catalog', '查列表或进课。已在作答页（singleQuestion/do 或 homework/do）直接调用 auto_answer 或 read_questions。课表查章节和作业用 overview 加课程 open_id 或准确 title，一次返回目录完成数/总数、首个未标记单元和作业，不重复查章节；已进课可直接用 overview。只看课表用 courses，章节 chapters，作业 homework，自动切菜单。open_id 打开一项，offset 续读，next_page 翻页。公开选课 discover，详情 course_info。不报名、不提交。',
    { kind: { type: 'string', enum: Object.keys(catalog).filter(kind => catalog[kind]) }, offset: integer(0, 10000), title: text, open_id: text, next_page: flag }, ['kind'], [...read, ...click, ...wait]),
  tool('read_questions', '只读当前作业或章节测验的小批题干、选项、实填值与页面公布的解析，每次最多八题，并同步软件题目面板。保留 question id 用于填写；含图、截断、混淆字体或复杂题型不自动填写。用户要求自动作答时使用 auto_answer。',
    { question_range: range, assignment_id: text, offset: integer(0, 10000), limit: integer(1, 8) }, [], [...read, 'document.compare', 'questions.publish']),
  tool('answer_questions', '填写 Agent 已核实的答案并逐题回读。使用 read_questions 刚返回的 question_id 和当前选项字母或 blanks；保留冲突的已有作答，拒绝变化的题目和不支持题型。不会保存或交卷。',
    { total: integer(0, 10000), answers: { ...array(object({ question_id: text, source: text, choices: array(text, 16), blanks: array(text, 16) }, ['question_id']), 8), minItems: 1 } }, ['answers'], [...read, ...click, 'document.fill', 'document.compare', 'questions.publish']),
  tool('study', '章节学习。传目录原名 target_title 和资源类型 target_resource 精确选择同名视频或课件。read_only 只读任务标记和视频进度。current_only 限当前组。跳过已完成内容，等待事件后核对平台标记，遇测验或讨论交回 Agent。',
    { read_only: flag, current_only: flag, target_title: text, target_resource: {type:'string',enum:['video','document']}, video_only: flag, muted: flag }, [], [...read, ...wait, ...click, 'document.scroll', 'document.select', 'media.read', 'media.play', 'media.mute', 'media.wait', 'workflow.checkpoint']),
  tool('read_document', '查看或推进当前课件。read_only=true 仅观察。支持定位的内嵌 PDF 可传 page 指定页码，不传则按链接页码前进一页。须核对阅读器实际页码，不把翻页当作任务完成。',
    { read_only: flag, page:integer(1,9999) }, [], [...read, ...wait, ...click, 'document.scroll', 'document.select']),
  tool('discussion', '读取当前章节讨论题目和最多六条匿名回复。用户已要求回复时，由 Agent 独立组织正文，再携带当前 discussion_id 和 reply 调用；发布后回读，结果不明时不自动重发。',
    { discussion_id: text, reply: text }, [], [...read, ...wait, ...click, 'document.fill', 'document.compare', 'workflow.checkpoint']),
].filter(tool => tool.name !== 'discussion' || discussion)
