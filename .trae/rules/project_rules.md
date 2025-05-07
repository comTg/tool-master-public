# 项目开发规范

本文档旨在定义本项目开发过程中需要遵循的规范和约定，以确保代码质量、提高开发效率和团队协作。

## 1. 框架与版本 (Framework & Versions)

- **Next.js**: 15.2.4
- **React**: 19.0.0
- **Node.js**: 请确保使用 Node.js >= 18.x (建议使用 pnpm 管理 Node 版本或参考项目 `.nvmrc` 文件（如果存在）)
- **TypeScript**: ^5.x

## 2. 主要依赖与库 (Key Dependencies & Libraries)

- **UI 框架 (UI Framework)**: 
    - Ant Design (`antd`)
    - Tailwind CSS
- **UI 组件 (UI Components - Primitives)**: Radix UI (`@radix-ui/*`)
- **图标库 (Icon Library)**: Lucide React (`lucide-react`)
- **CSS 工具 (CSS Utilities)**: 
    - `class-variance-authority`
    - `clsx`
    - `tailwind-merge`
    - `tailwindcss-animate`
- **主题管理 (Theme Management)**: `next-themes`
- **状态管理 (State Management)**: 
    - Recoil (`recoil`)
    - Zustand (`zustand`)
    *开发者应在特性开发前讨论并统一选择使用其中一种，以保持一致性。*
- **代码编辑器/高亮 (Code Editor/Highlighting)**: 
    - CodeMirror (`@codemirror/*`)
    - Monaco Editor (`monaco-editor`, `@monaco-editor/react`)
    - React Syntax Highlighter (`react-syntax-highlighter`)
- **路由 (Routing)**: Next.js App Router (基于 `src/app` 目录结构)
- **数据请求 (Data Fetching)**: 
    - 优先使用 Next.js 内建功能 (Route Handlers, Server Actions, `fetch` API)。
    - 可考虑 `SWR` 或 `React Query` (如果后续引入)。
- **工具库 (Utility Libraries)**: `ahooks`
- **拖拽 (Drag and Drop)**: `@dnd-kit/*`

## 3. 代码规范 (Coding Standards)

- **语言 (Language)**: TypeScript。遵循 `tsconfig.json` 中的严格模式 (`"strict": true`)。
- **格式化 (Formatting)**: 
    - 使用 Prettier (推荐配置) 和 ESLint 进行代码格式化和质量检查。
    - 定期运行 `pnpm lint` 并修复所有问题。
- **命名规范 (Naming Conventions)**:
    - 组件文件及导出: PascalCase (e.g., `MyComponent.tsx`, `export function MyComponent() {}`)
    - 非组件TS/JS文件: kebab-case (e.g., `image-converter.ts`)
    - 变量/函数: camelCase (e.g., `myVariable`, `calculateValue()`)
    - 类型/接口: PascalCase (e.g., `type UserProfile = { ... };`, `interface IProduct { ... }`)
    - CSS 类名: kebab-case (e.g., `.my-custom-class`)
- **路径别名 (Path Aliases)**: 使用 `@/*` 别名从 `src` 目录导入 (e.g., `import MyComponent from '@/components/MyComponent';`)。
- **模块化 (Modularity)**: 
    - 保持组件和函数短小精悍，专注于单一职责。
    - 合理组织文件和目录结构，参考现有 `src/` 下的结构。
- **注释 (Comments)**: 
    - 对复杂逻辑、非直观代码或重要决策点添加清晰、简洁的注释。
    - JSDoc 风格的注释用于函数和组件的 props。
- **错误处理 (Error Handling)**: 
    - 为 API 调用、异步操作和潜在的运行时问题实现健壮的错误处理机制。
    - 使用 `try...catch`，并考虑用户友好的错误提示。
- **禁止使用 (Discouraged APIs/Patterns)**:
    - 避免直接操作 DOM，优先使用 React 的声明式方式。
    - 严格限制 `any` 类型的使用，追求强类型以提高代码健壮性。
    - 避免在组件内部定义其他组件，除非有充分理由（如 HOC 模式的特定场景）。

## 4. 组件规范 (Component Standards)

- **组件库使用 (Component Library Usage)**:
    - 优先使用 Ant Design (`antd`) 和 Radix UI (`@radix-ui/*`) 提供的组件构建界面。
    - 图标统一使用 `lucide-react`。
    - 使用 Tailwind CSS 进行样式定制和布局。利用 `clsx` 或 `tailwind-merge` 处理条件类名。
- **自定义组件 (Custom Components)**:
    - 可复用的自定义组件应放置在 `src/components/shared/` 目录。
    - 特定页面或功能的组件可放置在 `src/components/{feature-name}/` 下。
    - 确保自定义组件具有良好的文档（Props说明、使用示例），特别是对于复杂组件。
    - 高度关注组件的可访问性 (ARIA attributes, keyboard navigation, semantic HTML)。
- **状态管理 (State Management in Components)**:
    - 组件局部状态使用 React Hooks (`useState`, `useReducer`)。
    - 全局或跨组件共享的状态，根据团队决策选用 Recoil 或 Zustand。

## 5. 版本控制 (Version Control)

- **Git 工作流 (Git Workflow)**: 
    - 推荐使用 Gitflow 或类似的基于特性分支的工作流。
    - 主分支 (e.g., `main` or `master`) 应保持稳定，可随时部署。
    - 开发新功能或修复 Bug 时，从 `develop` (或 `main`) 分支创建特性分支 (e.g., `feature/xxx`, `fix/yyy`)。
    - 通过 Pull Request (PR) / Merge Request (MR) 合并代码，确保代码审查。
- **Commit Messages**: 
    - 遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范。
    - 示例: `feat: add user login functionality`, `fix: correct calculation error in checkout`

## 6. 包管理 (Package Management)

- **工具 (Tool)**: 必须使用 `pnpm` (`"preinstall": "npx only-allow pnpm"` 已在 `package.json` 中配置)。
- **依赖管理 (Dependency Management)**:
    - 添加新依赖前，请先检查是否已有可替代的库，避免不必要的依赖膨胀。
    - 定期审查并更新依赖 (`pnpm update`)，但重大版本升级需谨慎测试。

## 7. 构建与部署 (Build & Deployment)

- **开发服务器 (Development Server)**: `pnpm dev`
- **生产构建 (Production Build)**: `pnpm build` (注意: `next.config.ts` 中配置了构建时忽略 ESLint 错误，但开发过程中应解决这些错误)。
- **代码检查 (Linting)**: `pnpm lint`

## 8. 测试 (Testing)

- *(当前项目未明确集成测试框架)*
- **建议 (Recommendation)**: 
    - 考虑引入 Jest 和 React Testing Library (RTL) 进行单元测试和集成测试。
    - 对核心业务逻辑、复杂组件和工具函数编写测试用例。
    - 目标是提高代码覆盖率，确保代码质量和应用稳定性。

## 9. API 使用规范

- **内部 API**: (待补充，例如项目内部定义的通用服务或数据接口)
- **外部 API**: (待补充，例如项目中使用的第三方服务 API，需注意密钥管理和使用限制)
- **禁止使用的 API 示例 (Placeholder)**:
    - `document.write()`
    - `eval()` (除非绝对必要且理解风险)
    - 避免使用已废弃的浏览器 API 或库特性。

## 10. 目录结构约定

- `src/app/`: Next.js App Router 页面和布局。
- `src/components/`: React 组件。
    - `src/components/ui/`: 通常指 Shadcn/ui 生成的或类似的原子UI组件。
    - `src/components/shared/`: 项目内可复用的通用组件。
    - `src/components/{feature}/`: 特定功能模块的组件。
- `src/lib/`: 工具函数、配置文件、第三方库的封装等。
- `src/hooks/`: 自定义 React Hooks。
- `src/actions/`: Next.js Server Actions。
- `src/types/`: TypeScript 类型定义。
- `public/`: 静态资源。

---
*本文档会根据项目进展和团队反馈持续更新。*