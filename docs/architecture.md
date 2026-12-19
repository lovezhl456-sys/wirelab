# Wirelab 代码导航

画布和对话是两个独立页面，复用同一个工作流执行器。浏览器直接加载 ES 模块。运行项目不需要打包，也不用维护模块文件清单。启动方式见 [README](../README.md#本地运行)。

## 先按要改的行为找代码

| 要改的行为 | 从这里开始 | 职责边界 |
| --- | --- | --- |
| 页面启动、切换实验室、退出教程 | [app/workspace.js](../src/app/workspace.js) | 管理页面主体、样式和会话生命周期。画布的对象组装在 [app/canvas.js](../src/app/canvas.js) |
| 拖动、吸附、断线、插入 | [canvas/pointer.js](../src/canvas/pointer.js) 与 [connections.js](../src/canvas/connections.js) | 指针操作生成意图，连接操作修改图。端口是否合法由工作流层判断 |
| 线缆、彗尾和电弧 | [canvas/renderer.js](../src/canvas/renderer.js) 与 [effects/](../src/canvas/effects/) | 每帧绘制、特效和参数面板分别维护，图快照不保存动画状态 |
| 节点定义、分支、循环和汇合 | [workflow/node-types.js](../src/workflow/node-types.js)、[graph.js](../src/workflow/graph.js) 与 [runner.js](../src/workflow/runner.js) | 管理节点、端口、连线约束和执行。退款规则放在 [workflow/refund/](../src/workflow/refund/) |
| 退款画布上的运行、单步和断点 | [refund/session.js](../src/refund/session.js) 与 [inspector.js](../src/refund/inspector.js) | 响应用户的运行操作，展示当前节点的输入、输出和选路理由 |
| 历史回放、两次运行的首个分歧 | [history/archive.js](../src/history/archive.js)、[comparison.js](../src/history/comparison.js) 与 [replay.js](../src/history/replay.js) | 存取快照、对齐步骤和控制播放分开。对话评测与发布预览复用对齐算法 |
| 子流程发布、模板校验与样本批量对比 | [subflow/versions.js](../src/subflow/versions.js) 与 [release/](../src/subflow/release/) | 管理版本、预览及发布界面。子图组装与出口校验集中在 [workflow/subgraphs.js](../src/workflow/subgraphs.js) |
| 节点实验台、字段固定和命中规则 | [studio/node-lab.js](../src/studio/node-lab.js) 与 [inspection.js](../src/studio/inspection.js) | 用当前运行或历史快照展示结果，工具面板由 [controller.js](../src/studio/controller.js) 调度 |
| 多轮规划、记忆和执行 | [dialogue/engine/planner.js](../src/dialogue/engine/planner.js) 与 [execution.js](../src/dialogue/engine/execution.js) | 规划器维护会话，执行器按轮读取记忆并运行工作流。[session.js](../src/dialogue/session.js) 负责读写和恢复，[views/](../src/dialogue/views/) 负责展示 |
| 多场景、模拟客户与策略评测 | [dialogue/scenarios/](../src/dialogue/scenarios/)、[simulation/](../src/dialogue/simulation/) 与 [experiments/](../src/dialogue/experiments/) | 场景规则、客户行为、评测与对比各自独立。模型请求统一由 [model-client.js](../src/dialogue/model-client.js) 发送 |
| 教程和自动演示 | [tutorial/catalog.js](../src/tutorial/catalog.js)、[courses/](../src/tutorial/courses/) 与 [runner.js](../src/tutorial/runner.js) | 课程声明步骤和通过条件。运行器处理定位、操作和重试，手动操作与「下一步」沿用相同判定 |

## 两个页面如何协作

1. [画布入口](../src/app/canvas-entry.js)和[对话入口](../src/app/dialogue-entry.js)静态导入各自的应用和工作区。首屏只加载当前实验室的样式与共用样式。跨页面教程再加载另一页的标记、样式和模块。
2. 工作区为每次挂载创建一个[会话](../src/shared/session.js)。正式会话按原有存储键读取草稿、历史和对话。练习使用独立的临时存储、样本和取消信号。退出时取消练习任务，接回原页面及滚动位置。
3. 工作流执行器通过调用方传入的回调报告节点和连线事件。退款调试、对话执行和子流程预览复用这套执行规则。修改退款金额判定时，先看工作流层，再检查这三个调用方。

## 修改约定

- 新模块用相对路径并显式写出扩展名。保留两个 HTML 的相对入口，静态服务可以挂到子路径。模块内部的资源地址要区分页面相对路径与模块相对路径。
- 通用 DOM、主题、图标和会话生命周期放在 [shared/](../src/shared/)。业务代码不反向导入教程或应用入口。新增跨目录依赖前，在[结构测试](../tests/architecture.test.mjs)中查看依赖方向。
- 页面共用的主题、导航和历史图形放在 [base.css](../styles/base.css)，其余样式按 [canvas/](../styles/canvas/) 和 [dialogue/](../styles/dialogue/) 分开。[教程样式](../styles/guide.css)最后加载。
- 新课程放到对应课程文件，给每一步提供 `test`，检查实际结果。录入字段要验证最终值，异步操作要等结果写回。给 [教程测试](../tests/tutorial.test.mjs) 和 [浏览器用例](../tests/browser/center.mjs) 添加相应覆盖。
- 样本放在 [fixtures/](../fixtures/)，静态标记放在 [assets/](../assets/)。第三方组件和许可保留在 [vendor/](../vendor/)。格式化遵循仓库的 Prettier 配置，排除第三方文件、样本和既有验收结果。

## 首屏加载与类型检查

- 画布加载 Rete 和基础编辑工具。首次进入退款流程、工作流工具或查看子流程记录时，由 [画布入口](../src/app/canvas.js) 共享一次加载。直达退款、工具和分支的链接会提前准备需要的模块。节点实验台运行前才加载执行器。
- 对话页先显示会话规划、消息和联动图。第一次发送时再加载执行器，选择「模型工作流」时才加载模型接口。加载失败会保留输入，不新增对话记录。
- [首屏回归](../tests/browser/startup.mjs)用独立浏览器上下文统计两个默认页面到网络空闲前的脚本请求。画布上限 40 个，对话页上限 30 个。用例同时检查不应提前加载的模块、首次打开工具和失败后重试。新增脚本时先核对它是否属于首屏。
- [jsconfig.json](../jsconfig.json) 用 TypeScript 检查原生 JS。用已有 TypeScript 5.9.3 运行 \`tsc -p jsconfig.json\`，不生成产物。更改页面静态控件的 ID 或标签后，运行 \`node scripts/page-types.mjs\` 同步[控件声明](../types/page-elements.d.ts)。结构测试会检测遗漏。
- 第三方连线和手套绘制函数的接口声明放在对应 JS 旁边。物理引擎的[上游源码](../vendor/upstream/aemotion-physics.ts)单独保存，避免同名 TS 源码覆盖[浏览器实际加载的 JS](../vendor/aemotion-physics.js)。保持上游文件和原许可完整。

## 验证改动

在仓库根目录运行以下命令。第一条只检查模块与入口，第二条执行全部单元测试。

```sh
node --test tests/architecture.test.mjs
node --test tests/*.test.mjs
```

[浏览器验收脚本](../tests/browser/)通过 [review/run.mjs](../review/run.mjs) 启动。先启动本地静态服务，根据修改范围选择分组。以下命令依次验证首屏加载、画布编辑、教程隔离、桌面自动演示和手动操作。

```sh
node review/run.mjs check startup
node review/run.mjs check editor
node review/run.mjs check inline
node review/run.mjs check center
node review/run.mjs check manual
```

默认站点为 `http://127.0.0.1:8000/`。用 `WIRELAB_URL` 指定其他入口，保留末尾斜杠。浏览器依赖、旧版本迁移和性能测试见[验收说明](../review/审查整改与验收.md)。[历史报告](../review/results/)只描述当时的版本。
