# 牵挂 · Reminisce

[简体中文](#简体中文) · [English](#english) · [DSH CLI](#dsh-cli)

**`dsh-reminisce`** · v0.1.0 · DeepSeek Harness · Node.js ≥ 22.15 · Offline preview

> 在 QQ 约好的事，到了 B 站也能接着聊。  
> Make a plan on QQ. Pick it up on Bilibili.

## 简体中文

**牵挂** 是一个为 DeepSeek Harness（DSH）设计的记忆插件。它能在不同私聊平台上跟进同一件事，记住约定的最新变化，并在合适的时候起草一句问候。

如果你说「明天下午三点面试，结束了问问我」，牵挂会记下三点是面试开始的时间。只有你明确约定了询问时间，它才会在那个时间之后生成定时草稿。

**当前版本提供离线演示和 DSH 服务接口。** QQ、B 站和发送回执均为模拟。演示使用中文规则，不需要模型、账号或 API 密钥。插件不会自行轮询或发送私信。

### 一件事，两个入口

| 在演示里这样说 | 你会看到 |
| --- | --- |
| QQ ·「记住，改天一起去玩。」 | 新增一条牵挂，日期留空。 |
| B 站 ·「就这个周六吧。」 | 原来的事项更新了日期，仍然只有一条。 |
| QQ ·「改到明天 15:00 问我。」 | 快进到指定时间后出现草稿。预览不会增加询问次数。 |
| B 站 ·「这周不去了。」 | 回到 QQ 再试一次，刚才的草稿会被拦截。 |

### 试一试

下载并解压源码，用浏览器打开 [dsh-reminisce.html](./dsh-reminisce.html)。点「QQ 记下约定」，按顶部提示完成六步演示。也可以自由输入「查看牵挂」「我在忙」「忙完了」「暂停」「恢复」或「把这件事忘掉」。刷新网页即可清空本次演示。

如果已经安装 Node.js，请在仓库根目录运行以下命令。无需安装其他依赖。

```sh
node examples/demo.js
node --test
```

第一条命令会跑完上面的故事，最后显示「旧稿已拦截。模拟发送次数 0」。第二条命令默认运行 57 项独立测试，跳过 19 项需要宿主源码的测试。修改规则或网页模板后，运行 `node examples/build.js` 重新生成演示页。

### 什么时候会问

- **指代明确才更新。** 同时有两场面试时，一句「过了」会触发澄清。已绑定账号负责识别身份，昵称只用来称呼对方。
- **尊重暂停和忙闲。** 说「先别问，等我自己说」后，换平台或改期都不会解除暂停。你仍然可以主动告诉它结果。
- **先检查，再预览。** 敏感标记、勿扰时段、刚聊过天或有待核对的回执，都会阻止定时预览。发送模拟器会复查最新版本，超时后等待核对。
- **区分取消与忘掉。** 取消会结束跟进。忘掉会从插件状态中删除该事项和来源关联。防重放摘要与必要的计数仍会保留。宿主的原始对话、索引和备份由宿主管理。

[示例配置](./examples/config.json) 使用洛杉矶时区，默认 22:00 至次日 08:00 勿扰，最近一次私聊后等待 10 分钟。模拟询问默认每件事一次、每天最多一次。定时预览窗口从约定时刻起持续 24 小时。接入时请使用用户确认的时区。

### 接入 DSH

[安装验证](#dsh-cli) 仅注册 `reminisce` 服务。调用方需要提供经验证的私聊事件、当前账号绑定、共享事务存储和时钟。两个平台用同一份状态，避免各存一条记录。

| 接口 | 用途 |
| --- | --- |
| `await app.receive(event)` | 根据已核验的事件引用更新状态，等事务提交后再确认。 |
| `app.view(principal)` | 查看待跟进事项、称呼、忙闲与待核对摘要。视图和列表回复均不返回协调令牌。 |
| `app.preview(principal)` | 取一条符合条件的草稿，无合适事项时返回 `null`。 |

**可选的 lifeStore 适配器** 通过 `dsh-reminisce/adapters/whale01` 单独导入。它复用宿主事务，按原始私聊身份校验读写。默认关闭入账和预览。使用前请阅读[适配器调用约定](./adapters/whale01/README.md)。设置 `WHALE01_SOURCE` 后可运行全部 76 项测试。

**[第四轮统一协调器](./adapters/whale01/README.md#统一协调器)** · 在配套宿主测试副本中，旧主动私信与牵挂共用同一把写锁。占位后若主人取消或改期，旧稿不能进入模拟派发。遇到未知回执，即使进程重启也必须先核对。该扩展默认关闭，未接入实际发送器。

**[第三轮开发版](./TESTS.md#round-3)** · 可信宿主可以单独启用跨端占位和回执核对。两端同时拿到草稿时，只有一端能占位。回执未知时，即使重启也不会自动补发。若另行接入宿主清理函数，遗忘还可核对关联的近期记录和搜索索引。默认仍只删除牵挂，归档和备份不会改动。仓库不包含宿主补丁或真实发送器。

**[F001 专项复验](./TESTS.md#f001)** · 提交 `ad26288` 对应的源码在 Windows 11 原版和补丁版宿主上均通过 68 项测试。隔离 DSH 重启前后的 20 次普通读取都保留了待核对摘要，均未返回协调令牌。测试使用虚构消息和模拟回执。本轮未测试线上调度或真实送达。

详见[宿主接入指南](./HANDOFF.md)和[示例适配器](./examples/port.js)。

**许可** · 本仓库公开展示源码，目前未附开源许可证。

---

## English

**Reminisce** (牵挂) is a memory plugin for DeepSeek Harness (DSH). It tracks unfinished plans across private chats, remembers changes, and suggests a follow-up when the timing is right.

Suppose you say, “My interview starts at three tomorrow. Ask me how it went afterward.” Reminisce records three as the start of the interview. It leaves the follow-up time open until you specify when to ask.

**This release includes an offline demo and a DSH service interface.** The QQ and Bilibili inboxes and delivery receipts are simulated. The demo understands a limited set of Chinese phrases and runs without a model, account, or API key. The plugin has no background poller and sends no messages.

### One plan across two chats

The English translations below explain what the demo does. Use the Chinese phrases or the guided buttons to try it.

| Demo input | What happens |
| --- | --- |
| QQ · 记住，改天一起去玩。 | “Remember, let's go out sometime.” One plan is created with no date. |
| Bilibili · 就这个周六吧。 | “Let's make it this Saturday.” The same plan gets a date. |
| QQ · 改到明天 15:00 问我。 | “Ask me tomorrow at 3 pm.” Advance the clock to preview a draft. The ask count stays at zero. |
| Bilibili · 这周不去了。 | “I'm skipping it this week.” The simulator blocks the earlier draft on QQ. |

### Run the demo

Download and extract the source, then open [dsh-reminisce.html](./dsh-reminisce.html) in a browser. Click **QQ 记下约定** and follow the top button through six steps. Refresh the page to reset the in-memory demo.

With Node.js installed, run these commands from the repository root. No third-party packages are required.

```sh
node examples/demo.js
node --test
```

The first command runs the scenario above. It ends with a blocked draft and zero simulated sends. The second runs 57 standalone checks and skips 19 that require host source code by default. After editing the rules or HTML template, run `node examples/build.js` to rebuild the page.

### Follow-up rules

- **Resolve ambiguity first.** If two interviews are pending, “I passed” prompts a question. Verified account bindings establish identity. Display names can change independently.
- **Keep pauses across channels.** Switching platforms or rescheduling a paused plan leaves it paused. You can still report the outcome yourself.
- **Check eligibility before asking.** Quiet hours, recent conversation, a busy or sensitive flag, and uncertain deliveries suppress scheduled previews. The simulator rechecks the latest revision and waits for reconciliation after a timeout.
- **Cancel or forget.** Cancelling ends follow-up. Forgetting removes the item and its source references from plugin state. Replay protection and necessary counters remain. The host manages original chats, indexes, and backups.

The [sample configuration](./examples/config.json) uses Los Angeles time, quiet hours from 22:00 to 08:00, and a ten-minute cooldown after a private message. By default the simulator asks once per item and at most once per local day. A scheduled draft is eligible for 24 hours after the requested time. Set the user's confirmed time zone when integrating.

### Integrate with DSH

The [CLI check](#dsh-cli) registers the `reminisce` service. The host supplies verified private events, current account bindings, a transactional store shared across channels, and a clock.

| API | Behavior |
| --- | --- |
| `await app.receive(event)` | Update state using a verified event reference. Wait for the commit before acknowledging it. |
| `app.view(principal)` | Read plans, names, availability and pending delivery summaries. Views and list replies omit reservation tokens. |
| `app.preview(principal)` | Return one eligible draft or `null`. |

To reuse an existing lifeStore, import the [optional adapter](./adapters/whale01/README.md) from `dsh-reminisce/adapters/whale01`. Pass a verified private principal on every call. Intake and scheduled previews are disabled by default. Set `WHALE01_SOURCE` to run all 76 tests.

**[Round 4 coordination](./adapters/whale01/README.md#统一协调器)** · With the matching test host, legacy proactive DMs and Reminisce reservations share the same write lock. The final check blocks stale plans after cancellation or rescheduling. Uncertain outcomes survive a restart and require reconciliation. The extension is opt-in and has no live transport.

**[Round 3 development build](./TESTS.md#round-3)** · A trusted host can opt into cross-channel reservations and receipt reconciliation. Only one contender can reserve a draft. An unknown outcome blocks retries across restarts. An optional host hook can also clear linked recent records and rebuild the search index. By default, forgetting is limited to plugin state. Archives and backups are outside the hook's scope. The repository includes neither a host patch nor a live sender.

**[F001 retest](./TESTS.md#f001)** · The source at `ad26288` passed all 68 tests on both the original and patched hosts on Windows 11. Across a DSH restart, all 20 ordinary reads returned pending summaries without exposing the reservation token. The tests used synthetic messages and simulated receipts. Production scheduling and live delivery were outside this retest.

See the [adapter example](./examples/port.js) and the [integration guide in Chinese](./HANDOFF.md).

**License** · The source is available for inspection. No open-source license has been granted.

---

## DSH CLI

**可选 · Optional** — 在源码根目录用临时 DSH 配置验证安装和卸载。  
Run from the repository root with the `dsh` CLI installed. These commands use a temporary profile.

<details>
<summary>macOS / Linux</summary>

```sh
(
  set -eu
  temp_dir="$(mktemp -d)"
  export DSH_HOME="$temp_dir/dsh"
  dsh plugin --profile reminisce-test add "link:$PWD"
  dsh --profile reminisce-test --dump-config
  dsh plugin --profile reminisce-test remove dsh-reminisce
  dsh --profile reminisce-test --dump-config
)
```

</details>

<details>
<summary>Windows PowerShell</summary>

```powershell
$oldHome = $env:DSH_HOME
try {
  $env:DSH_HOME = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
  dsh plugin --profile reminisce-test add "link:$($PWD.Path)"
  dsh --profile reminisce-test --dump-config
  dsh plugin --profile reminisce-test remove dsh-reminisce
  dsh --profile reminisce-test --dump-config
} finally {
  $env:DSH_HOME = $oldHome
}
```

</details>

第一次输出应包含 `dsh-reminisce`，第二次应已移除。  
Check that `dsh-reminisce` appears in the first configuration dump and disappears from the second.

### Service example

宿主插件声明 `inject: ['reminisce']` 后，可在挂载期间连接服务。  
Declare `inject: ['reminisce']` in the consuming plugin. Supply a host adapter as `port` and a trusted IANA time zone as `zone`.

```js
const app = ctx.get('reminisce').connect(port, { zone })
```

在 DSH 之外，也可以直接使用同一个工厂函数。  
Outside DSH, use the same factory directly.

```js
import { createReminisce } from 'dsh-reminisce'

const app = createReminisce(port, { zone })
```
