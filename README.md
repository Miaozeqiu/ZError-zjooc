# ZError · 在浙学网站能力包

本仓库维护在浙学的网站规则、经验及执行流程。GitHub Actions 将同一提交的文档、图谱、图标和隔离编译包统一发布为 `experience.json`。桌面软件提供通用浏览器操作、凭据隔离和授权校验。

## 开发

```sh
npm ci
npm run dev
```

网站经验地址继续使用 `http://127.0.0.1:8818/experience.json`。不增加 `/v2` 路径或版本参数。保存源码后自动重编译，下一次工具调用使用校验后的新包；当前调用固定原代码版本。修改文档下次请求即生效。

`npm run build` 输出 `dist/experience.json` 与 `dist/runtime.json`；`npm run build:publish` 将完整网站包整理到 `dist/release/`。只发布编译后的 IIFE、SHA-256 及严格工具定义，不向客户端下发 TypeScript 源码；没有旧版脚本产物或回退流程。包内 `apiVersion:2` 只用于格式校验。

## 工具与边界

工具使用 `browser_site_zjooc__` 前缀。登录用 `login`，学生课表、章节、作业和公开课用 `catalog`，章节与课件用 `study`、`read_document`，作业用 `read_questions`、`answer_questions`、`auto_answer`。后台运行 `sync_review`。本站暂未提供讨论发布工具。

查课程进度和作业可从学生课表直接调用 `catalog(kind="overview", title="准确课名")`。返回整个目录有完成标记的叶子数及总数，不将首屏条数当作总进度。目录中的同名视频与文档按 `id` 选择，进入小节后用 `target_title` 和 `target_resource` 核对页签。播放器结束后核对页面或同课程目录的完成标记。Windows 支持用 `read_document({page:2})` 定位同一份内嵌 PDF。请以阅读器实际显示的页码为准。

读题、填答和复核按小批次进行，实填状态同步到软件题目面板。`auto_answer` 依次使用官方解析、本机解析缓存、登录题库、本地题库和模型；`sync_review` 由运行包声明为页面自动任务，打开解析页后分批采集，只有全部题目可靠时才上传一次完整副本。应用账号令牌由通用宿主注入，脚本和 Agent 均不可读取。未知、含图、截断或混淆字体题目保留给 Agent 核对，不保存、交卷或伪造完成状态。详见 [作答边界](skills/zjooc/references/homework.md)。原生浏览器仍需实站回归；本仓库 CI 负责编译契约及确定性流程样例。

## 校验与发布

```sh
npm test
npm run build:publish
```

推送到 `main` 后，GitHub Actions 校验成功才会将完整网站包发布到 [GitHub Releases](https://github.com/Miaozeqiu/ZError-zjooc/releases)。[下载最新版 experience.json](https://github.com/Miaozeqiu/ZError-zjooc/releases/latest/download/experience.json)。附件的 `revision` 是源提交 SHA。`release.json` 记录版本、源提交、文件大小和 SHA-256，供匿名 API 限流时校验下载。PR 只校验，失败时保留上一版。本地运行 `npm run build:publish` 在 `dist/release/` 预览附件，仓库中跟踪的 `skills/zjooc/runtime.json` 与 `dist/runtime.json` 同步。

MIT，见 [LICENSE](LICENSE)。
