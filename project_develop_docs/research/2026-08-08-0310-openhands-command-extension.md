# OpenHands 命令/工具可扩展机制研究：OpenHandsClient 命令接口化设计依据

> 创建日期: 2026-08-08 03:10
> 场景: 移植 OpenHands 消费层核心（src/openhands-client）后，用户提出"新增命令能否做成可扩展接口"（OCP 落点）。当前 OpenHandsClient 13 个命令全是类方法，新增需改类。本次调研 OpenHands 架构对"命令接口 + 注册表"的做法与启示，为设计决策提供依据。
> 来源: 本地源码 `D:/learn/agent/openhands-sdk`（OpenHands software-agent-sdk，含 openhands-sdk / openhands-tools / openhands-agent-server 三包）；`D:/learn/agent/openhands`（前端桌面端，与控制面组织无关）
> 调研日期: 2026-08-08
> 基于: `research/2026-08-03-0154-openhands-agent-sdk.md`（SDK 架构）+ `research/2026-08-04-0645-openhands-acp-client.md`（ACP client 机制）——本文补充"控制面命令/工具面如何组织与扩展"专项，不重复前两份正文。

## 核心发现（一句话）

**OpenHands 的开闭边界切在"能力类型"（工具/agent 类型）上，不切在"控制方法"上——控制面命令走类方法 + 装饰器路由（显式登记），只有可插拔能力走 `dict + register + resolve` 注册表。13 个控制命令是否接口化，取决于"命令是否会成为第三方扩展点"。**

## 1. 四层组织的实际取证

| 层面 | OpenHands 实际做法 | 性质 | 新增一处要改 |
|------|-------------------|------|-------------|
| **控制面命令（REST 端点）** | FastAPI 装饰器 + 独立函数，按域拆 `*_router.py`，`api.py` 显式 `include_router`（~25 个） | 类方法式硬编码（薄壳） | 同域：router 加一个函数；新域：router + service + api 一行 + models |
| **工具能力** | `register_tool(name, factory)` + 全局 dict + `Resolver = Callable[[dict, ConversationState], Sequence[ToolDefinition]]`，定义文件底部显式注册 + import 副作用 | **真注册表** | 新建工具目录 + `register_tool()` + 让默认 agent 带上（preset） |
| **Agent/subagent 类型** | `register_agent(name, factory_func, description)` + dict + `register_agent_if_absent`（多来源优先级：programmatic/file/plugin 冲突静默跳过） | **真注册表** | 继承 AgentBase 实现 step() + 可选注册 |
| **ACP 协议命令** | `conn.prompt/cancel/fork_session` 类方法直接调用；`session_update` 用 `if/elif isinstance` 链分派（5 分支 + fork 前置特判） | 类方法/硬编码分支 | 改 acp_agent.py |

**关键取证**：
- `sdk/tool/registry.py`：`_REG: dict[str, Resolver]` + `register_tool` + `resolve_tool`（缺失抛 KeyError）+ `list_usable_tools`——**工具注册表全形态**
- `sdk/subagent/registry.py`：`_agent_factories: dict[str, AgentFactory]` + `register_agent` + `get_agent_factory`（查表 + 缺省映射 + 报错列可用项）——**最接近"接口 + 注册表"的模板**
- 注册表惯例贯穿：marketplace / llm_registry / prompts / secret_registry——**凡可扩展能力集合都做 dict + register + resolve**
- 无 Command Pattern：agent-server 无 dispatch 表；`acp_agent.py` 的分派是 isinstance 链

## 2. 端点 → 内部命令的映射（三层薄委托）

```
conversation_router.py（HTTP 壳，装饰器函数）
  → conversation_service.py（会话生命周期服务，方法与端点一一对应同名）
    → EventService / LocalConversation（SDK 层）
```

- 每层都薄：HTTP 壳不掺业务、业务在服务层——硬编码代价控制在"两行委托"级别
- 映射是手写调用，非表驱动；扩展 = 加端点函数 + 加服务方法，两处显式改动
- 最长链路示例：`POST /{id}/switch_acp_model` → `event_service.switch_acp_model` → `conversation.switch_acp_model` → `conn.set_config_option/set_session_model`（ACP JSON-RPC）

## 3. 对 OpenHandsClient 命令接口化的启示（直接决策依据）

### 3.1 OpenHands 的答案：能力扩展注册表化，控制命令类方法化

OpenHands **没有**把控制命令做成 Command Pattern，原因与我们的场景直接相关：

1. **控制面端点是 HTTP 协议契约**——协议契约需要显式登记（改 router 文件是必然），OpenHands 接受这一点
2. **核心控制方法（prompt/cancel/fork）是协议级原语**——变体有限、变更受协议约束，做成注册表是过度设计
3. **`session_update` 用 isinstance 链**——类型私有且有限时，表驱动没有收益

### 3.2 什么时候才值得做注册表

> 只有当命令真会成为**第三方扩展点**（用户会写自定义命令）时，才值得上 `subagent/registry.py` 式注册表：`dict[str, CommandFactory]` + `register_command(name, factory)` + 查表分发，工厂返回"命令对象"（带 `execute(ctx)`），并用 `register_*_if_absent` 处理多来源优先级（programmatic/file/plugin 冲突静默跳过）。

### 3.3 反面教材警示

`acp_agent.py` 4182 行、`session_update` 的 isinstance 链已长到需要 fork 前置特判 + 5 分支，且每个分支内还有状态机（ToolCallProgress 的 terminal 转换判定）——**若命令有状态机/生命周期语义，纯 if/elif 会在第 8 个分支时开始疼**。OpenHands 的应对：`_ActionBatch`（dataclass 封装批量工具执行生命周期 + 注入回调解耦）——"把可变性用数据类装起来"。

## 4. 对本次决策的建议（含分歧点）

### 4.1 我们与 OpenHands 场景的差异

| 维度 | OpenHands 控制面 | 我们 OpenHandsClient |
|------|-----------------|---------------------|
| 命令本质 | HTTP 端点（协议契约） | 类方法（进程内 API） |
| 扩展主体 | 端点由服务端维护 | 命令由本模块 + 未来 serve/CLI/cu_*/e2e_* 消费 |
| 状态语义 | 端点无状态（服务层持有） | **命令共享 client 内部状态（state/facts/transport）** |
| 变更频率 | 协议演进低频 | 已见 3 轮扩展（8 命令 → +goal/list/result） |

### 4.2 三个选项（按 OpenHands 依据评估）

| 选项 | OpenHands 对应 | 评估 |
|------|---------------|------|
| **A. 完整命令接口化**（CommandContext + ClientCommand + registry，13 命令拆 commands/） | 无直接对应（OpenHands 不这么做）；参照 tool/subagent registry 形态 | 满足 OCP 最彻底；但命令共享 client 内部状态 → 需暴露 CommandContext（publicize 私有辅助），且 OpenHands 用同类场景（协议命令）不做此抽象 = **有过度设计风险** |
| **B. 注册入口混合**（保留方法，加 registerCommand + Command 接口） | 折中：类方法 + 可选注册 | 满足"新增命令不改类"；两种形态并存，新增/内置不同构 |
| **C. 保持现状**（YAGNI） | **OpenHands 实际姿态** | 命令是进程内 API 非协议契约；13 个命令 3 轮扩展但仍是有限集合；等待 serve/CLI 移植出现第二个消费方再抽象 |

### 4.3 关键判断（决策依据）

- **OpenHands 用"能力类型注册表 + 控制命令类方法"的混合，且跨 4+ 处复用注册表**——说明"接口 + 注册表"是该生态验证过的模式，但**只用于可插拔能力**，不用控制命令
- 我们 13 个命令**共享 client 内部状态**（这是与 tool registry 的本质区别：工具是独立能力，命令是同一对象上的操作）——命令接口化必须打包 CommandContext，把 private 辅助（assertStatus/commitTransition）publicize，**这是"命令接口化"比"工具注册表"更重的原因**
- 如果目标是"新增命令不改类"，**最轻的正确形态是 B**（注册入口 + Command 接口），13 个内置命令可逐步迁移；**最彻底的是 A**，但 OpenHands 依据表明控制命令做成注册表属过度设计，除非命令成为第三方扩展点

## 5. 结论

1. **OpenHands 佐证"命令接口化"不是错误方向，但也不是其自身对控制命令的选择**——它的开闭边界在能力类型（工具/agent），控制命令是类方法 + 显式登记。
2. **如果做，参照 `subagent/registry.py` 形态**：`dict[str, CommandFactory]` + `register_command` + `get_command`（含缺省映射 + 报错列可用项）+ 多来源优先级用 `register_*_if_absent`。
3. **决定是否做的判据**：命令是否成为第三方扩展点（用户写自定义命令）？当前**否**（消费方是 serve/CLI/cu_*/e2e_*，都是模块内部）；未来 e2e_* 的 `e2e_intervene` 可能让主 agent 发自定义命令——**到那时再上注册表**，现在保持类方法（C），把调研结论登记为决策依据。
4. **无论选哪个**：`session_update` 的 isinstance 链分派（commands.ts `handleTransportEvent`）已是 6 分支，若继续增长应参照 OpenHands `_ActionBatch` 思路（数据类封装生命周期）而不是无脑表驱动——这是比命令接口化更紧迫的可维护性点。

## 关联

- 前序：`research/2026-08-03-0154-openhands-agent-sdk.md`（SDK 架构/事件树/状态机）+ `research/2026-08-04-0645-openhands-acp-client.md`（ACP client/审批通道）
- 应用：`specs/modules/openhands-client.md`（命令接口化决策登记）+ `designs/openhands-client.md`（若实施则补充 Command 架构）
