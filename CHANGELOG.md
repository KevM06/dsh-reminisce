# Changelog

## Unreleased · 牵挂

### F001 · 协调令牌保护 / Reservation token privacy

普通视图和列表回复只返回待核对摘要。令牌保留在内部存储及受信协调器的占位结果中，重启后仍能核对旧回执。离线演示同步修复。新增 W15、W16，扩展 T21 和 C21。

Views and list replies now expose only public reservation fields. The trusted coordinator retains its token for reconciliation across restarts. The offline demo uses the same projection.

[Windows 专项复验](TESTS.md#f001)通过。复验后扩展独立 C21 探针，在占位后和重启后分别核对两端视图与四种列表口令，并在冷却结束后验证重复占位仍被拦截。插件运行逻辑和存储格式保持不变。

The Windows F001 retest passed. The standalone C21 probe now checks 20 ordinary reads across a restart and retries both drafts after the cooldown expires. Runtime behavior and storage are unchanged.

### 第三轮隔离开发 · Round 3

- 新增单独导入的控制接口和跨端占位协议。模拟器复用同一逻辑。宿主已有在途私信或主动计划时抑制预览，未知回执跨重启保留。
- 允许受信宿主显式提供关联清理函数，要求明确目标和版本。已提交的清理与索引修复分开确认，默认遗忘范围保持不变。
- 加强 QQ 身份和私聊来源校验。新增 Q01–Q10、W09–W14、跨进程 C21 和可选 C22。未接入线上调度器、真实发送器或生产存储。

The offline coordinator now shares one pending claim across channels. A host-supplied hook may extend forgetting to linked recent evidence and report index repair separately. Both capabilities are opt-in. Live delivery and server-side changes remain outside this repository.

### 前两轮 · Rounds 1 and 2

- 新增按需导入的 `dsh-reminisce/adapters/whale01`。在现有 lifeStore 事务内保存跨端事项，读写和定时预览默认关闭。
- 独立验证每次私聊身份，隔离不同绑定账号的消息编号。等到事务取得锁后复核事件与绑定，拒绝来源冲突、撤销绑定及非私聊输入。
- 新增 8 项适配器契约测试、19 项可选宿主集成测试。未启用真实平台发送，未修改宿主归纳和召回逻辑。

- 记录 `15907b7` 的 [Windows 隔离验收](TESTS.md#round-2)，收录单独运行的 C20 双进程探针。明确纯转发、附言及改期的处理范围。插件运行逻辑与版本不变。

The optional lifeStore adapter now scopes access and replay protection to the original private sender. Both intake and scheduled previews are opt-in. Host integrations use synthetic data. No live transport or host patch is included. The standalone C20 probe reproduces the two-process intake check from the Windows verification run.
