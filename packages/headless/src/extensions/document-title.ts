import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
// import TitleComponent from './TitleComponent'; // 你可以创建一个React组件来渲染标题

const DocumentTitle = Node.create({
  name: 'documentTitle', // 唯一的节点名称
  group: 'block document', // 属于块级节点，并且是文档的顶级节点
  content: 'inline*', // 允许内联内容，如文本
  defining: true, // 定义这是一个独立的节点类型
  draggable: false, // 通常标题不应该能被拖拽

  parseHTML() {
    return [{ tag: 'h1[data-type="document-title"]' }]; // 如何从HTML解析
  },

  renderHTML({ HTMLAttributes }) {
    return ['h1', mergeAttributes(HTMLAttributes, { 'data-type': 'document-title' }), 0]; // 如何渲染成HTML
  },

  // addNodeView() {
    // 可选：如果你想用React组件完全控制渲染和行为
    // return ReactNodeViewRenderer(TitleComponent);
  // },

  // 关键：确保文档总是以此节点开始
  // 这部分逻辑比较复杂，通常通过 editor.on('transaction', ...) 或 Prosemirror插件实现
  // 简单的方式是在初始化和内容变化时检查
});

export default DocumentTitle;