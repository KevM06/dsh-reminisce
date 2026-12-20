# 牵挂 · 可选的 lifeStore 适配器

适用于使用 `dsh-bili-whale` 1.1.0 存储接口的开发环境。宿主先完成私聊鉴权、消息分类和原事件写入。适配器根据该事件的 ID，从同一份 `lifeStore` 中读取原文，在现有事务里更新 `state.reminisce`。它不重复写入事件，不建新库，不启动调度器，也不发送消息。加载通用插件不会自动启用适配器。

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
- 进入写事务后再次核对绑定及原事件。宿主负责验证传入的身份和事件归属，适配器中的字段检查不能取代平台鉴权。示例采用合成事件，真实 Hub 字段需在目标环境核对。
- 不要把 `view` 的完整结果交给模型或其他会话。应按权限筛选，排除待核对令牌、敏感及暂停事项。原始事件已归档且热事件表中找不到时，本版拒绝入账。
- “忘掉”只清理插件自己的事项。原始事件、索引、历史和备份需由宿主另行处理。宿主的称呼归纳、召回排序和发送协调器并未修改。未接入真实入口或发送链。

## 从早期评审版切换

接口现要求每次提供原始私聊身份。旧版 `view('qq')`、`preview('qq')` 和 `receive(eventId)` 不再适用。适配器不公开底层存储端口。若已使用旧评审版的测试数据，请使用新的空测试库。默认内部 ID 和 QQ 防重放键已变化，本版不自动迁移也不重放旧事件。

## Integration notes

Pass an authenticated private principal to every call. The host must verify the raw sender, classify direct messages, and commit the original event first. Use a live Set for revocable QQ accounts. Supply a separate store for each owner. The adapter updates only the host's Reminisce substate and starts no sender or timer. Both intake and scheduled previews default to off. Forgetting an item does not erase the host's original messages or backups.

See [TESTS.md](../../TESTS.md) for isolated test commands.
