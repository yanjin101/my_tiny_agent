# cordis 插件宿主（AI-native 开发范式）设计

> 已归档：2026-08-14（被 capability 模块方案取代——宿主并入 `src/capability/`，见 `project_develop_docs/specs/modules/capability.md`）
> 创建日期: 2026-08-14 01:50
> 场景: 引入 Cordis 插件框架（@deepseek-ai/cordis v4.0.1），建 src/cordis-host/ 插件宿主 + 示范插件（capability 服务）+ 插件骨架模板——给 coding agent"复制模板填业务"的 AI-native 开发范式。对齐 kimi align.md（DI×Scope 模板）+ dsh cordis-tutorial（插件模板）。
> 关联 spec: `project_develop_docs/specs/modules/archive/cordis-host.md`

## 目标终态

`@deepseek-ai/cordis` 在 dependencies；`src/cordis-host/` 宿主提供根 ctx + 服务注册 + 配置组合；capability 服务（`ctx.capabilities`）把 agent-gateway 的 capability 加载器包成 Cordis 服务；`templates/` 三份插件骨架模板（apply 函数 / Service 子类 / 消费 inject）——coder 复制模板填业务，新能力按模板开发。
        
        
## 架构

模块落点 `src/cordis-host/`（宿主基础设施，不耦合现有业务模块）。cordis 框架在 node_modules（隔离第三方框架）。

```mermaid
graph TD
    subgraph "cordis 框架（node_modules，隔离第三方）"
19
        CORDIS[@deepseek-ai/cordis<br/>Context/Service/plugin/inject]
    end
    subgraph "cordis-host 宿主（src/cordis-host）"
        HOST[index.ts createHost<br/>根 ctx + 插件列表装配]
        SVC[services/capabilities.ts<br/>CapabilitiesService extends Service<br/>ctx.capabilities]
        CON[consumer/demo.ts<br/>inject: capabilities 消费插件]
        TPL[templates/<br/>apply/Service/consumer 三模板]
    end
    subgraph "现有模块（不动）"
        AG[src/agent-gateway/<br/>capability-loader.ts 纯函数]
        WF[src/workflow/ 互补编排层]
    end
    CORDIS --> HOST
    HOST --> SVC
    SVC -->|复用 capability-loader 纯函数| AG
    HOST --> CON
    CON -->|inject 依赖| SVC
    HOST --> TPL
```

## 类型定义（先于实现，types.ts）

```ts
import type { Context, Service } from "@deepseek-ai/cordis";

/** 宿主装配：插件列表（函数插件 / Service 子类 / 带 inject 的插件） */
export type HostPlugin = (ctx: Context) => void;

/** createHost 选项——插件列表 + 可选初始 ctx 配置 */
export interface HostOptions {
  plugins: HostPlugin[];
  /** 附加配置（可选：服务初始化参数等） */
  config?: Record<string, unknown>;
}

/** capability 服务接口（包装 agent-gateway capability-loader） */
export interface CapabilityService extends Service {
  list(): { name: string; description: string }[];
  load(name: string): unknown;   // CapabilityDeclaration | undefined
}
```

> cordis 自身类型（Context/Service/plugin/inject）来自 `@deepseek-ai/cordis` 包，不重复定义；本项目只定义宿主侧类型。

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 根 ctx 创建 + 插件列表装配（createHost） | 具体业务能力实现（那是各插件） |
| capability 服务（包装 agent-gateway capability-loader 为 ctx.capabilities） | capability 声明格式/加载实现（agent-gateway 职责） |
| 插件骨架模板（templates/，coder 复制源） | 模板内容演化（随业务插件实践迭代） |
| 示范消费插件（验证 inject 闭环） | 生产消费插件（后续按需写） |
| 依赖：@deepseek-ai/cordis（+ 2 传递依赖）、agent-gateway capability-loader 纯函数 | 不依赖 workflow / openhands-client / openhands-mcp（模块边界 check 强制） |

> **module-boundaries 处理**：cordis-host → agent-gateway 的 capability-loader 复用需登记例外（check.config.json moduleBoundaries.rules 加 `from: cordis-host, to: agent-gateway` 或确认现有规则无冲突）——只允许 import capability-loader 纯函数，不 import agent-gateway 的 provider/CLI。

## 关键流程

### 宿主启动 + 插件装配

```mermaid
sequenceDiagram
    participant APP as 装配方（index.ts / 测试）
    participant HOST as createHost
    participant CORDIS as Cordis Context
    participant SVC as CapabilitiesService
    participant CON as 消费插件
    participant AG as agent-gateway capability-loader

    APP->>HOST: createHost({ plugins: [CapabilitiesService, consumerPlugin] })
    HOST->>CORDIS: new Context()
    HOST->>CORDIS: ctx.plugin(CapabilitiesService)
    CORDIS->>SVC: apply(ctx) → 注册 ctx.capabilities
    SVC->>AG: 复用 capability-loader（list/load 纯函数）
    HOST->>CORDIS: ctx.plugin(consumerPlugin)
    CORDIS->>CON: inject 满足（capabilities 已注册）→ apply(ctx)
    CON->>SVC: ctx.capabilities.list()
    SVC-->>CON: capability 列表
```

### 插件模板（templates/，coder 复制填业务）

对齐 cordis-tutorial 三形态 + align.md 的 scope 纪律：
1. **服务插件模板**：`Service` 子类 + `super(ctx, 'name')` + `declare module` 类型合并
2. **消费插件模板**：`inject: ['服务名']` + apply 内使用
3. **函数插件模板**：无依赖的 `apply(ctx)` 函数

> 模板头部写"scope 纪律"注释（对齐 align.md）：服务状态按身份归 App/Session/Agent；只注入自己 scope 或祖先。

## 设计原则

1. **模板即约束**（用户洞察核心）——插件骨架模板让 coder"只能这么写"，结构强制替代文档 LLM 自觉（对齐 align.md + cordis-tutorial 共同点）
2. **隔离第三方框架**（用户拍板）——cordis 在 node_modules，src/cordis-host/ 是业务代码区
3. **增量不迁移**——现有模块（agent-gateway/workflow）保持现状，Cordis 化是新能力通道；capability 服务只是包装现有加载器，不替代声明体系
4. **宿主极薄**——createHost 只做 ctx + 装配，业务全在插件；宿主不膨胀成业务容器
5. **与 workflow 互补**——workflow（编排层）决定"做什么"，模板（本模块）决定"怎么写"，两轨独立

## 待确认（design 定稿前）

- 宿主模块名：`src/cordis-host/`（spec 已定倾向，最终以 plan 为准）
- 配置组合形态：TS 装配（`createHost({plugins})`）——不引 YAML（本项目 config.ts 用 TOML，cordis.yml 是 dsh 原版，本项目用 TS 直装配更简单）
- 示范消费插件：`consumer/demo.ts`（仅验证 inject 闭环，非生产）
