export type DocumentTemplate = {
  id: string;
  label: string;
  fileName: string;
  buildContent: () => string;
};

const todayLabel = () => {
  const date = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
};

export const DOCUMENT_TEMPLATES: DocumentTemplate[] = [
  {
    id: 'example',
    label: 'Markdown 示例',
    fileName: 'Markdown 示例.md',
    buildContent: () => `---
title: Markdown 示例
tags: [写作, 示例]
---

# 从想法到发布

[toc]

## 写作清单

- [x] 标出 **重点** 和 *关键词*
- [ ] 插入一条脚注[^notes]
- [ ] 核对 ~~初稿~~ ==终稿==

> [!TIP] 试一试
> 双击表格可调整行列。点击公式或流程图上的编辑按钮可修改内容。

| 环节 | 负责人 | 进度 |
| :--- | :---: | ---: |
| 写作 | 作者 | 100% |
| 校对 | 编辑 | 50% |

## 代码和公式

\`\`\`typescript
const publish = (title: string) => title.trim();
\`\`\`

下标 H~2~O，上标 x^2^，行内公式 $E=mc^2$。

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}
$$

## 流程图

\`\`\`mermaid
flowchart LR
    A[写作] --> B[校对]
    B --> C[导出]
\`\`\`

[^notes]: 这是一条脚注。可以点击编号跳转。
`,
  },
  {
    id: 'tech-spec',
    label: '技术方案设计',
    fileName: '技术方案.md',
    buildContent: () => `---
title: 技术方案设计
date: ${todayLabel()}
tags: [技术方案, 架构]
---

# 技术方案设计

> [!NOTE] 背景与目标
> 简述本方案要解决的核心问题、业务背景和预期收益。

## 1. 整体架构

\`\`\`mermaid
flowchart LR
    Client[客户端] --> API[网关/服务]
    API --> DB[(存储)]
\`\`\`

## 2. 核心设计

| 模块 | 职责 | 关键依赖 |
| --- | --- | --- |
| 模块 A | 核心处理 | SQLite / Redis |
| 模块 B | 接口暴露 | REST / MCP |

## 3. 风险与回滚

- [ ] 数据兼容性验证
- [ ] 压测与监控告警
- [ ] 灰度与回滚预案
`,
  },
  {
    id: 'weekly-report',
    label: '工作周报',
    get fileName() { return `工作周报-${todayLabel()}.md`; },
    buildContent: () => `---
title: 工作周报 (${todayLabel()})
tags: [周报]
---

# 工作周报（${todayLabel()}）

## 本周完成

- [x] 完成核心功能开发与联调
- [x] 修复关键线上/测试问题

## 下周计划

- [ ] 推进下一阶段需求评审
- [ ] 性能压测与文档沉淀

## 风险与协调

> [!WARNING] 需要协助
> 列出阻塞项或需要跨团队确认的事项。
`,
  },
  {
    id: 'meeting-notes',
    label: '会议纪要',
    get fileName() { return `会议纪要-${todayLabel()}.md`; },
    buildContent: () => `---
title: 会议纪要 (${todayLabel()})
tags: [会议纪要]
---

# 会议纪要

- **日期**：${todayLabel()}
- **参会人**：
- **主题**：

## 讨论要点

1. 议题一：
2. 议题二：

## 结论与待办（Action Items）

| 待办事项 | 负责人 | 截止日期 | 状态 |
| --- | --- | --- | --- |
| 任务 1 | @ | ${todayLabel()} | 待处理 |
`,
  },
  {
    id: 'runbook',
    label: '排障与巡检记录',
    get fileName() { return `巡检排障-${todayLabel()}.md`; },
    buildContent: () => `---
title: 排障与巡检记录 (${todayLabel()})
tags: [运维, 排障]
---

# 排障与巡检记录

> [!IMPORTANT] 现象描述
> 记录报错信息、影响范围及发生时间。

## 排查命令与日志

\`\`\`bash
# 检查服务状态与最近日志
\`\`\`

## 根因分析

- 根本原因：

## 修复与复盘

- [ ] 临时止损措施
- [ ] 长期预防改进
`,
  },
];
