# modules — 模块文档索引

> 场景: 模块开发规范 7.3 定义的一级索引，每个模块一个摘要文件，相对链接到 spec/design/plan

## 职责

`project_develop_docs/modules/{module}.md` 对应每个代码模块的文档索引，文件内用相对路径链接到该模块的 spec/design/plan。

## 写入时机

每完成一个模块的开发文档（至少写了 Spec），必须：
1. 在 `module-index.md` 添加一行
2. 在 `modules/` 下创建对应的摘要文件

## 规范

- 每个文件对应一个模块（文件名 = 模块名）
- 文件内用相对路径链接到 `../specs/`、`../designs/`、`../plans/` 下的对应文档
