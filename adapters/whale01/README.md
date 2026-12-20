# 牵挂 · 可选的 lifeStore 适配器

适用于使用 `dsh-bili-whale` 1.1.0 存储接口的开发环境。宿主先完成私聊鉴权、消息分类和原事件写入。适配器根据该事件的 ID，从同一份 `lifeStore` 中读取原文，默认只在现有事务里更新 `state.reminisce`。它不重复写入事件，不建新库，不启动调度器，也不发送消息。加载通用插件不会自动启用适配器。

## 调用方式

以下是隔离环境的宿主代码片段。宿主提供 `life`、`ctx`、时区、账号绑定表和可信事件。不要把聊天输入当成这些参数。

```js
import { createWhale01Host } from 'dsh-reminisce/adapters/whale01'

const host = createWhale01Host({
  life,
  zone: confirmedTimeZone,
  verifiedQQAccounts: verifiedOwnerAccounts,
  enableIntake: true,   // 仅在隔离验证中显式打开
  allowPreview: false,
  connect: ctx.get('reminisce').connect, // 可省略，默认调用相同的核心工厂
})

// 主调方必须先验证原始私聊发送者和事件来源。
const result = await host.receive(principal, storedEvent.id)
const current = host.view(principal)
const suggestion = host.preview(principal) // 预览关闭时返回 null
```

| 参数 | 约定 |
| --- | --- |
| `principal` | 每次传入可信入口创建的对象，含 `channel`（`qq` 或 `bili-dm`）、原始发送者字符串 `actor`、`verified: true`、`scope: 'private'`、`source: 'direct'`。只传频道名称会拒绝。 |
| `verifiedQQAccounts` | 同一位用户已验证的 QQ 账号字符串集合。用同一个 Set 可随时撤销，数组仅在初始化时复制。不可传用逗号分隔的字符串。 |
| `ownerActor` | 可选的稳定内部 ID。默认从绑定的 B 站用户 ID 派生。每份存储只对应同一位用户。切换账号或更换绑定来源时应重建适配器。 |
| `enableIntake`、`allowPreview` | 均默认关闭。前者控制本适配器的读写，后者单独控制定时预览。宿主禁用时拒绝读写，宿主暂停时抑制定时预览。 |
| `receive` 第三个参数 | 允许受信宿主指定 `targetId`、`replyEventId`、`expectedRevision`、`confirmed`、`sensitive`，不得用外部正文构造授权信息。 |

## 身份与数据

- QQ 只接收已绑定账号的规范化 `observed` 事件。校验频道、角色、来源、发送者、目标和宿主去重键。原文优先使用 `data.rawText`，旧记录仅移除受控的开头标签。绑定账号之间共享事项，但消息编号按原始账号区分。
- B 站只接受 `life.identity.owner.mid` 对应的私聊 `received` 事件。目标、可见性、主人标记、回执编号和事件键必须一致。分享卡片不进入此路径。
- 进入写事务后再次核对绑定及原事件。宿主负责验证传入的身份和事件归属，适配器中的字段检查不能取代平台鉴权。[第二轮隔离验收](../../TESTS.md#round-2) 通过目标版本的入口函数核对了合成事件。换用其他宿主版本时应重新核对字段。
- `view` 和 `receive` 的列表回复共用一份字段白名单。`pending` 每条只包含 `channel`、`at` 和仍存在的 `id`、`revision`。已遗忘的记录不再返回事项 ID，旧记录可以没有修订号。两条路径都不会返回 `token`。
- 不要把完整结果交给模型或其他会话。应按权限排除敏感及暂停事项。原始事件已归档且热事件表中找不到时，本版拒绝入账。
- 默认“忘掉”只清理插件自己的事项。受信宿主可以显式接入下方的关联清理扩展。宿主的归纳、召回和真实发送链由宿主维护。

## 控制接口

普通适配器只提供 `receive / view / preview`。下面的对象仅交给宿主的唯一协调器。测试中可以用它模拟对账。不要向聊天入口、模型工具或其他插件公开令牌和控制对象。

```js
import { createWhale01Control } from 'dsh-reminisce/adapters/whale01/control'

// options 与上文相同，入账和预览仅在临时测试库开启。
const control = createWhale01Control({ ...options, enableCoordination: true })
const draft = host.preview(principal)
const claim = await control.reserve(principal, draft)
if (claim.status === 'reserved') {
  await control.settle(principal, claim.token, 'unknown')
  // 仅演示。虚构平台已明确确认没有发出这次问候。
  await control.settle(principal, claim.token, 'not-sent')
}
```

- `enableCoordination` 默认关闭。占位在同一宿主事务中复查身份、草稿内容、修订、时间、暂停和预算，不合格返回 `blocked`。占位成功也不会发送。宿主有待核对私信、正在准备主动联系或主人已禁止主动联系时，预览和占位均让出机会。
- 受信协调器从成功的 `reserve` 结果取得令牌。重启后仅通过受保护的宿主存储恢复原占位，禁止把原始记录交给普通调用方或写入日志。无法核对时保留未知状态。若旧探针依赖 `view().pending[].token`，请改由受信测试端核对原占位。参见 [F001 专项复验](../../TESTS.md#f001)。
- 主人所有渠道共用一个待核对位置。超时、重启或 `unknown` 不会释放它。核对后任一仍有权限的宿主入口均可结算。`not-sent` 释放机会，`sent` 以占位时间计入预算。回执晚于改期或遗忘时不覆盖当前事项。重复令牌无效。
- 该协议只约束使用它的调用方。宿主仍须统一旧调度器、草稿和最终发送闸门。真实平台回执、占位后撤权与实际派发之间的竞态尚未验收。不要把测试占位当作外发许可。

## 统一协调器

第四轮离线实验要求宿主提供 `life.followupTransaction`。原版 1.1.0 和第三轮宿主没有这个扩展。仅受信宿主可创建本对象，旧 `control` 不能单独结算联动占位。普通 `host` 与 DSH 服务的公开方法没有变化。

```js
import { createWhale01Coordinator } from 'dsh-reminisce/adapters/whale01/coordinator'

// 使用与 host 相同的测试库、时区、私聊策略和可撤销账号集合。
const coordinator = createWhale01Coordinator({ ...options, enableUnifiedCoordination: true })
const draft = host.preview(principal)
const reservation = await coordinator.reserve(principal, draft)
if (reservation.status === 'reserved') {
  const { operationId } = reservation
  const phase = await coordinator.begin(principal, operationId)
  if (phase === 'dispatching') {
    await coordinator.settle(principal, operationId, { status: 'unknown' })
    // 仅隔离演示。测试平台确认没有发出，才允许释放。
    await coordinator.settle(principal, operationId, { status: 'not-sent', verified: true })
  }
}
```

| 调用 | 执行规则 |
| --- | --- |
| `reserve(caller, draft, { draftId }?)` | 复核当前草稿和宿主规则，原子写入双方占位。返回 `blocked` 或 `reserved` 与内部操作 ID。开启强制草稿时需要已定稿且正文、渠道与目标一致的宿主草稿。B 站草稿不能授权 QQ。 |
| `begin(caller, operationId)` | 只允许原始账号调用。复核最新主人消息、原稿、时间、预算、宿主策略及权限版本。失效时返回 `blocked` 并同事务释放未派发的占位。成功只进入模拟 `dispatching` 阶段，不调用网络。 |
| `settle(caller, operationId, outcome)` | 仍获授权的同一主人入口可跨端核对。模拟 `sent` 需要非空且未使用的 `receipt`。明确未发需要 `not-sent` 和 `verified: true`。未知时保留双方记录。重复结算、旧控制接口单边结算或直接派发均拒绝。 |

- **并发**　宿主私信先占位时牵挂让出机会。牵挂先占位时旧私信在预检、占位和最终派发时均须复核。第四轮宿主测试副本也提前推迟部分主动任务。公开评论和动态沿用原有策略。只覆盖共用此存储和检查路径的调用方。
- **主人回复**　`auto: false` 不能证明消息是回复。受信宿主可用 `life.reserveOwnerReply(eventId, request)` 处理最近十分钟内最新的、已验证的 B 站主人文字私信。必须在派发前再次检查，不能使用旧消息、转发、图片或任务标记冒充。普通 CLI 不会自动获得这一例外。QQ 入口的鉴权仍由宿主负责。
- **恢复**　操作 ID、原始令牌、账号绑定和核对凭据只能留在受保护的宿主进程及临时库。重启后从权威检查点核对同一操作。普通视图或脱敏导出不能用于恢复。若调用方已撤权，拒绝派发并保留记录，由仍有权限的入口核对。跨进程运行时，各进程都必须使用同一规范化存储路径和最新的可信绑定，内存 Set 不能自动同步其他进程。
- **范围**　模拟回执只更新本次实验记录，不构造真实平台发送事件。未接线的发送器、未接入的对话入口、真实平台回执、真实发送前后的崩溃恢复均未验收。不要把 `dispatching` 当作外发许可。清理联动中的数据时仍需遵守宿主的在途保护。

## 关联遗忘

仅在隔离库向 `createWhale01Host` 和 `createWhale01Control` 的同一份配置传入同步函数 `redactSources(state, sourceIds)`。未经改动的 1.1.0 没有提供这个扩展。本仓库不含宿主实现。调用方应先确认目标，在 `host.receive` 的第三个参数提供 `targetId` 和 `expectedRevision`。缺少目标或版本会要求澄清。

1. 适配器复核该事项所有来源和当前绑定。宿主函数只在同一写事务中处理这些来源。成功须返回 `{ scope: 'linked-hot', sources: sourceIds.length, memories: count }`，其中 `count` 是清理的记忆数。混合证据、缺失来源、撤权或不支持的关联应抛错，让该事务回滚。遇到拒绝时原事项仍在，不能回复“已忘掉”。
2. 首次提交同时写入 `state.reminisce.indexPending`。然后在第二个加锁事务中从已提交的检查点调用宿主 `rebuildIndex()`，核对成功状态和修订号后清除标记。若索引失败，`result.linked.index` 为 `pending`。重启后执行 `await control.repairIndex(principal)`，修复成功返回 `rebuilt`，无待办时返回 `idle`。不要重放删除指令。
3. `rebuilt` 只确认当前全文索引重建。来源键、去重摘要、必要计数和未知回执仍保留。归档、备份、平台原聊天和未纳入扩展的派生内容均不能承诺已清除。详见 [C22](../../TESTS.md#round-3)。

## 转发边界

以下为此次验收中上游入口的行为。牵挂只处理入口提交的规范化文本。

| 输入 | 入口交给适配器的内容 | 牵挂结果 |
| --- | --- | --- |
| QQ 纯转发 | 宿主可能保留一条含 `[转发消息]` 占位的 `observed` 事件 | 返回 `ignored`，不新增事项 |
| QQ 转发并附言 | 只有发送者自行输入的附言，未提取转发正文 | 按普通文本处理，明确要求记住时可创建事项 |
| B 站分享卡片 | 由宿主标记为外部来源 | 拒绝作为主人指令入账 |

若要拒绝所有带转发组件的消息，需要由上游在提取纯文本前识别组件。现有行为保持不变。

## 从早期评审版切换

接口现要求每次提供原始私聊身份。旧版 `view('qq')`、`preview('qq')` 和 `receive(eventId)` 不再适用。适配器不公开底层存储端口。若已使用旧评审版的测试数据，请使用新的空测试库。默认内部 ID 和 QQ 防重放键已变化，本版不自动迁移也不重放旧事件。

## Integration notes

Pass an authenticated private principal to every call. The host must verify the raw sender, classify direct messages, and commit the original event first. Use a live Set for revocable QQ accounts. Supply a separate store for each owner. By default, the adapter updates only the host's Reminisce substate and starts no sender or timer. Both intake and scheduled previews default to off. In this mode, forgetting an item leaves the host's original messages and backups intact.

Views and list replies expose only `channel`, `at`, and any existing `id` and `revision` on a pending reservation. Recover the original token only from the trusted reservation result or protected host state. Never forward raw records to a model, chat or log.

Only a trusted coordinator should import `dsh-reminisce/adapters/whale01/control`. Opt in with `enableCoordination: true` to reserve a preview and reconcile its outcome. An unknown receipt blocks all channels until explicitly settled. For linked erasure, a separate synchronous host hook must acknowledge the exact sources inside the same transaction. If index rebuilding fails, retry `repairIndex` after restart. Neither option enables a live sender or erases archives.

The opt-in `dsh-reminisce/adapters/whale01/coordinator` subpath requires the matching test host. It checks and records both reservations in a single transaction. Only the original account may begin a simulated handoff. Another verified account of the same owner may reconcile the outcome. Uncertain outcomes survive restarts. No network transport or production scheduler is enabled.

For a QQ forward without a caption, the host can retain a placeholder event while Reminisce creates no item. A sender's own caption is processed as normal text and may create a plan. The forwarded body is excluded. Bilibili share cards are rejected as external content.

See [TESTS.md](../../TESTS.md) for isolated test commands.
