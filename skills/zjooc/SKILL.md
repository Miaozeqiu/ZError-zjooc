---
name: zjooc
description: 在浙学官网 https://www.zjooc.cn/ 。登录、浏览学生课程、读取和填写作业，推进用户指定的章节。
license: MIT
---

# 在浙学

已有站内页面时先复用。首次进入可直接打开 https://www.zjooc.cn/ ，登录后学生课程列表地址为 https://www.zjooc.cn/ucenter/student/course/build/list 。按返回的 `id` 传给 `open_id`，无需重新列出同一页。

本站流程由本仓库的 `runtime.json` 提供，软件只执行通用浏览器命令、凭据隔离和权限校验。不要调用旧版平台工具或猜测宿主中有本网站专用能力。

- 找新课直接打开 https://www.zjooc.cn/course ，调用 `catalog(kind="discover")` 读取公开课卡片。用同一工具传 `kind="discover", open_id` 打开指定详情。切到新标签后用 `kind="course_info"` 读取开课期次、学校、状态和参加入口。两者均不报名。只有获用户授权时才可点击「立即参加」，遇到付费、学分认定、个人信息或协议确认需先停下。报名后从学生课程列表核对，不把公开课当作已选课。

- 登录调用 `browser_site_zjooc__login`。账号密码只在聊天中的安全表单填写，等待用户点击「继续」。模型不会读取密码。仅 `loggedIn=true` 表示已核对成功。
- 返回 `captcha` 时仅使用本次登录回执附带的原图。看不到图片、无法确认或用户要求手动验证时，保留当前登录页，提示用户在网页完成登录并暂停。不要用脚本、截图、刷新或重新导航寻找验证码。
- 学生课程和章节列表使用 `browser_site_zjooc__catalog`，`kind` 为 `courses` 或 `chapters`。`chapters` 返回叶子学习单元，`total` 不是顶层章数；章与节的层级按真实目录核对。按 `offset` 继续当前页，网页分页用 `next_page`。`open_id` 来自刚读取的条目，按名称打开须唯一匹配。课程仅点击卡片内“进入学习”，不触及退出课程或证书按钮。作业列表尚未适配，使用真实页面菜单进入后再读取题目。
- 用户要求作答时使用 `browser_site_zjooc__auto_answer`，每批最多四题，按回执的 `assignment_id` 与 `next_offset` 续批；用户限定题号时传 `question_range={start,end}`，不得扩大范围。只读使用 `browser_site_zjooc__read_questions`（最多八题）；手工核实后的答案可用 `browser_site_zjooc__answer_questions` 填写并回读。实填状态自动显示在软件题目面板；`verified` 仅表示实填一致，不表示答案正确或已交卷。
- 解析采集由 `sync_review` 页面自动任务执行，无需 Agent 轮询。只使用完整且可靠的官方答案；不上传个人作答、分数或学生资料。后台不弹登录、不调用模型；题库未登录时由作答工具请求应用登录。
- 当前章节使用 `browser_site_zjooc__study`。`read_only=true` 只复核，`current_only=true` 限定当前小节，`video_only=true` 限定媒体。视频在一次工具调用中等待事件，之后重新检查平台标记。遇到测验或讨论交回 Agent 处理，再继续原用户范围。
- 返回 `workflowPending=true` 时保留了检查点。恢复先重新读页面，不重放旧 DOM 定位。发布结果不明时不自动再次发送。

细则见 [登录](references/login.md)、[章节与阅读](references/study.md)、[作业与测验](references/homework.md)。

## 范围与完成依据

只处理用户指定的课程、作业、章节及授权操作。域名、frame/loader 与题目指纹每次重新校验。已存在的不同答案或草稿保留。媒体结束、滚到末页、工具正常返回均不等于平台登记完成。页面规则未命中或平台能力不支持时说明阻塞，不猜测、不伪造完成回执。

本地补充经验可以保存用户允许的章节/作业 HTTPS 快捷网址，使用前核对站点、课程和实际落地页。共享仓库不保存用户账号、密码、Cookie、会话地址、真实课程资料或聊天记录。
