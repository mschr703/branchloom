<p align="center">
  <img src="../../src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>面向 Windows 的 AI 编程智能体编排与协作项目规划工作区。</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>下载 Windows 版</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/zh-cn/">网站</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/cFXXkQjUV6">Discord</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/zh-cn/demo/">交互式演示</a> &nbsp;·&nbsp;
  <a href="#start">快速上手</a> &nbsp;·&nbsp;
  <a href="#features">功能一览</a> &nbsp;·&nbsp;
  <a href="#source">从源码构建</a>
</p>
<p align="center">
  <a href="../../README.md">English</a> · <a href="de.md">Deutsch</a> · <a href="fr.md">Français</a> · <strong>简体中文</strong> · <a href="ru.md">Русский</a> · <a href="es.md">Español</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="ja.md">日本語</a>
</p>

先在白板上画出功能草图，再把工作拆成任务。例如，你可以让 Codex CLI 和 Claude Code 各负责一项任务，在各自的 Git 工作树中并行工作。合并前，逐项检查代码变更。你可以独自在本地文件夹中工作，也可以邀请队友加入同一个看板（预览功能）。规划任务无需 AI 账号。

[![将任务移至规划列，然后在 Branchloom 的表格视图中按名称找到同一项任务](../assets/atlas-tasks.gif)](https://gitbranchloom.com/zh-cn/demo/)

*录屏展示的是 Windows 版 Branchloom。Atlas 是示例项目，一款徒步路线指南。任务和智能体配置均为虚构示例。[查看看板](../assets/atlas-board.png) · [查看表格](../assets/atlas-table.png)*

[在浏览器中试用 Branchloom 演示版](https://gitbranchloom.com/zh-cn/demo/) · [搜索文档](https://gitbranchloom.com/zh-cn/docs/)<br>
此模拟使用示例数据，不会运行真实的智能体。

<a id="start"></a>
## 创建第一个任务

1. **打开项目。** 从 [Windows 最新版发布页](https://github.com/mschr703/branchloom/releases/latest) 下载 `Branchloom-Setup-<version>.exe` 安装程序。打开存放代码的文件夹。如果需要在相互隔离的环境中并行工作，请选择已有初始提交的 Git 仓库。
2. **试用看板。** 选择「**新建任务**」，输入“编写测试运行说明”，然后按 Enter 键。切换到「**表格**」，为同一张卡片设置下一步、截止日期或优先级。
3. **配置智能体。** 单独安装命令行工具（CLI），然后登录服务商账号。账号由服务商管理，费用和使用限额也由服务商设定。在「**智能体**」中通过[智能体诊断](../AGENT_DIAGNOSTICS.md)检查配置，为当前任务选择配置文件。Branchloom 支持 Codex CLI、Claude Code、Gemini CLI、Antigravity CLI（预览版）和自定义命令。
4. **选择工作目录。** 智能体默认在项目文件夹中工作。如果需要独立的代码副本，请在启动前启用单独的 [Git 工作树](../WORKTREES.md)。合并前请审查[代码更改](../DIFF_REVIEW.md)和测试结果。

安装程序目前尚未签名。通过安装程序安装的应用会在应用更新前征求你的同意。便携版和源码版需要手动更新。录屏使用的是当前源码构建的版本，可能比已经发布的安装版更新。

**应用语言** · 你可以在「设置」中选择德语、英语、法语、简体中文或俄语。不同视图的翻译进度有所不同，部分控件仍显示德语。页面上方列出了八种语言的 README，其中另外三种语言仅用于本文档。

## 先画出功能草图，再决定如何实现

假设你要给徒步路线指南添加离线地图。用户保存一条徒步路线后失去网络信号，再次打开地图时会发生什么？试着在白板上画出这一过程，把各个步骤连起来，添加注释，再对照代码检查计划。在你选择要放到看板上的内容之前，草图会一直保留为草稿。

![浏览白板工具，放大查看路线并切换主题](../assets/atlas-canvas.gif)

[查看静态图](../assets/atlas-whiteboard.png) · [白板指南](../WHITEBOARD.md) · [规划工作流](../WORKFLOW_PLANNING.md)

## 协调团队工作（预览版）

一个智能体可以准备地图数据，另一个负责构建离线视图。先约定好如何交接，让第二个智能体就数据格式提问，最后一起检查双方的成果。

- **共享项目。** 使用邀请码加入托管项目。如果想自行托管，请[通过 Tailscale 连接设备](../TEAM_TAILNET_PREVIEW.md)，并在主机上保持 Branchloom 运行。成员只能看到获准访问的项目。
- 在创意区导入 Trello 看板，选择卡片并核对标题和描述，然后请团队管理智能体拟订计划。确认草案后再将任务添加到看板。
- **共同规划。** 查看谁在线，围绕卡片展开讨论，并将更改提案提交给所有者或项目管理员审批。共享看板、对话和草稿都保存在项目中。
- **在合适的设备上运行。** 每位成员都可以使用自己的代码副本和 CLI。启动智能体和共享其输出需要分别授权。
- **检查结果。** 对比文件和修订版本，有共享预览时也请一并查看。仅凭数据字段一致，无法判断最终应用能否正常运行。

Branchloom Cloud 正在测试中，Premium 订阅即将开放。欢迎加入 [Discord](https://discord.gg/cFXXkQjUV6) 获取最新消息，我们也会不定期发放免费的云端测试码。

[团队工作区](../TEAM_SYNC.md) · [智能体交接](../TEAM_MEMBER_HANDOFF.md) · [团队审查](../TEAM_REVIEW.md)

## 记下做出决定的原因

把实地考察笔记与离线地图和相关的 Git 提交关联起来。下一个任务需要了解背景时，就可以沿着这些链接查找。关系图展示了已保存笔记之间的联系。

![在深色主题中沿链接浏览笔记，并将关系图的显示范围缩小到相邻笔记](../assets/atlas-notes.gif)

[查看静态图](../assets/atlas-memory.png) · [记忆功能指南](../MEMORY.md) · [项目对话](../PROJECT_CHAT.md)

<a id="features"></a>
## 还能做什么？

| 需求 | 可用功能 |
| --- | --- |
| 收集需求 | [创意](../IDEAS.md)、[选择性导入 Trello 内容](../IMPORT.md)、附件和可选的[语音输入](../VOICE.md)。 |
| 规划版本发布 | [日历](../CALENDAR.md)、里程碑、标签、优先级、任务拆分、依赖关系和[批量更新](../BULK_BOARD.md)。 |
| 分头处理独立的更改 | [并行运行](../PARALLEL_RUNS.md)、每张卡片独立的开发环境、项目终端和[冲突检查](../CONFLICT_RADAR.md)。 |
| 自动执行重复流程 | [工作流步骤](../WORKFLOW_STEPS.md)、可按需启用的限时[队列](../QUEUE.md)和明确的审批节点。 |
| 回复等待答复的智能体 | [待决事项收件箱](../DECISION_INBOX.md)、关联问题、[任务修订](../TASK_REVISIONS.md)和会话恢复（需相关工具支持）。 |
| 审查界面 | [线框图](../CARD_WIREFRAME.md)、[本地网页预览](../BROWSER.md)、截图记录和简短的[问题回放](../BUG_REPLAY.md)。 |
| 追溯更改 | [活动](../ACTIVITY.md)、已保存的[会话记录](../SESSION_EVIDENCE.md)、Git 历史和[集成队列](../INTEGRATION_QUEUE.md)。 |
| 用手机查看进展 | 通过独立的只读 [iPhone 配套应用预览版](../MOBILE_IOS.md)（内部 TestFlight 预览；无法运行智能体或编辑卡片）查看获准访问的团队信息。 |

## 数据存储与运行权限

本地项目的元数据保存在 SQLite 中。智能体使用运行设备上的 CLI 权限和服务商账号。共享项目数据会发送到协调器。智能体的浏览器访问权限默认关闭，启用时需要使用已获批准的本地地址。[安全暂停](../PROJECT_PAUSE.md)会在经过检查的节点阻止新工作启动。如需停止已经运行的进程，请另行查看相应会话。

<a id="source"></a>
## 从源码运行

请使用 Windows 11、Node.js 24.15+ 和 Git。如果没有匹配的预编译二进制文件，安装原生依赖时可能还需要 Visual Studio C++ Build Tools。

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

开发命令会在 `127.0.0.1:5181` 启动 Vite 并打开 Electron。按 **Ctrl+C** 停止运行。如需构建生产版本，请先执行 `npm run build`，再执行 `npm start`。你可以用[智能体诊断](../AGENT_DIAGNOSTICS.md)查找已安装的工具。登录和服务商提供的使用额度需另行管理。

[架构](../ARCHITECTURE.md) · [仓库导览](../REPO_MAP.md) · [贡献指南](../../CONTRIBUTING.md) · [发布指南](../RELEASE.md)

正在关注或在 Windows 上试用 Branchloom？欢迎为仓库点 Star 以跟踪新版本，或提交 [Issue](https://github.com/mschr703/branchloom/issues) 反馈工作流建议和问题。

## 许可证

当前源码采用 [PolyForm Noncommercial 1.0.0](../../LICENSE) 许可证。商业使用须另行取得书面许可。此前以 MIT 许可证发布的版本仍适用原有条款。[许可详情](../COMMERCIAL_LICENSING.md)
