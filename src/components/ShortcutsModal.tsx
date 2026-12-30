import React, { useEffect } from 'react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUT_GROUPS = [
  {
    title: '导航与文档',
    items: [
      { keys: '⌘P / ⇧⌘P', desc: '切换文件 / 命令面板' },
      { keys: '⌘N / ⌘O', desc: '新建 / 打开文件' },
      { keys: '⌘W / ⇧⌘T', desc: '关闭 / 恢复标签' },
      { keys: '⌃Tab / ⌃⇧Tab', desc: '下一个 / 上一个标签' },
      { keys: '⌃G', desc: '跳到行或行列，如 8:3' },
      { keys: '⌘G / ⇧⌘G', desc: '下一处 / 上一处匹配' },
      { keys: '⇧⌘O', desc: '挂载本地文件夹' },
      { keys: '⇧⌘F / ⌘K', desc: '全局搜索' },
      { keys: '⌘F', desc: '查找与替换' },
      { keys: '⌘S / ⇧⌘S', desc: '保存 / 另存为' },
      { keys: '⌘,', desc: '偏好设置' },
    ],
  },
  {
    title: '编辑与排版',
    items: [
      { keys: '⌘B / ⌘I', desc: '加粗 / 斜体' },
      { keys: '⌘E / ⇧⌘H', desc: '行内代码 / 高亮' },
      { keys: '⇧⌘K', desc: '插入代码块' },
      { keys: '⌥⌘K', desc: '插入或编辑链接' },
      { keys: '⌘L', desc: '切换待办状态' },
      { keys: '⌥↑ / ⌥↓ / ⇧⌥↓', desc: '移动 / 复制当前行' },
      { keys: '⌘V / ⇧⌘V', desc: '粘贴表格 / 纯文本' },
      { keys: 'Tab / ⇧Tab', desc: '表格跳格 / 列表缩进' },
      { keys: '/ 或 [[', desc: '快捷插入 / 文档双链' },
      { keys: '[[文档#', desc: '补全目标文档中的标题' },
      { keys: '⌘ + 点击', desc: '跟随文档链接' },
    ],
  },
  {
    title: '视图与窗口',
    items: [
      { keys: '⇧⌘Enter', desc: '专注写作模式' },
      { keys: '⌥⌘P', desc: '幻灯片演示' },
      { keys: '⌘/', desc: '快捷键' },
      { keys: '双击顶栏空白', desc: '放大 / 还原窗口' },
      { keys: '双击预览内容', desc: '定位源码 / 编辑图表' },
      { keys: '拖出标签页', desc: '独立窗口打开' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <div
        className="app-dialog shortcuts-modal"
        data-testid="shortcuts-modal"
        role="dialog"
        aria-modal="true"
        aria-label="快捷键与语法速查"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preferences-header">
          <h3>快捷键</h3>
          <button type="button" className="ghost-close-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>

        <div className="shortcuts-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcuts-group">
              <div className="shortcuts-group-title">{group.title}</div>
              {group.items.map((item) => (
                <div key={item.keys} className="shortcut-row">
                  <span className="shortcut-desc">{item.desc}</span>
                  <kbd className="shortcut-kbd">{item.keys}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
