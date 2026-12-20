# 牵挂 · 隔离测试与验收记录

2026-12-20 · 0.1.0 · Node.js 24.22.3 · 测试时钟 + 虚构双端身份。

## Round 3

基于 `f8e7945` 的开发版。下表列出本轮复现目标。Windows 原生锁结果以本轮独立验收为准，第二轮的成绩仅适用于当时的提交。

| 命令 | 隔离环境和预期 |
| --- | --- |
| `node --test` | 无宿主时 47 项通过、19 项明确跳过。设置 `WHALE01_SOURCE` 指向可信 1.1.0 副本时应为 66 项通过、0 跳过。 |
| `node integration/check-processes.mjs` | C20，两个进程同时接收同一条消息，只创建一条牵挂。 |
| `node integration/check-coordination.mjs` | C21，QQ 和 B 站分别预览、同时占位，恰好一个成功。第三个进程验证未知回执仍阻止旧稿和重发，跨端核对只计一次。 |
| `node integration/check-forget.mjs` | C22，仅在另行准备的、具备下述清理函数的宿主副本上执行。 |

C20、C21、C22 均需设置 `WHALE01_SOURCE`，独立于 66 项。C20 和 C21 各运行三次。每次使用新的临时目录。C21 成功时应输出以下行。

```text
C21 PASS | contenders=2 reserved=1 blocked=1 restart=1 unknown=1 sent=1 askCount=1 pending=0
```

C22 使用宿主测试副本的 `tools/lib/reminisce-privacy.mjs` 导出的 `redactReminisceSources`。原版 1.1.0 没有该扩展。该探针以虚构私信创建、跨端改期、生成记忆和草稿，然后测试混合来源回滚、故意中断索引重建、重启修复、SQLite FTS 查询、无关记忆保留、去重及回执核对。宿主还需拒绝用已清理的占位记录重新提案或制作草稿。没有扩展时应报告 C22 未运行，不计为通过。

```text
C22 PASS | sources=2 memories=1 mixed=blocked index=rebuilt retained=1 replay=blocked
```

测试不调用真实发送器。跨进程占位不能证明外部平台只送达一次。C22 仅验证已覆盖的热记录与当前全文索引，不能证明归档、其他缓存、历史备份或聊天平台副本已擦除。

## Round 2

2026-12-20 · 被测提交 `15907b742767290cc55f2b28db9e803530b618ce` · Windows 11 Pro x64 · DSH 0.3.0-rc.4 · Node.js 24.22.3 · dsh-bili-whale 1.1.0。

根据第二轮 Windows 隔离验收报告，测试包清单的 30 个文件均匹配，包括 28 个仓库文件。被测源码没有改动，未应用宿主补丁。测试输入与账号均为虚构数据。

| 项目 | 验收结果 |
| --- | --- |
| A · 无宿主 | 演示拦截旧稿，模拟发送 0 次。31 项通过、19 项按条件跳过、0 失败。 |
| B · 未修改的宿主源码副本 | 使用 Windows 原生命名管道锁。50 项通过、0 跳过、0 失败，包括 A 的 31 项。 |
| C20 · 独立双进程探针 | 另跑 3 次，均退出 0。每次处理同一事件，一次创建、一次判重，最终一条记录、版本 1。 |
| C · DSH 隔离加载 | 从已安装的适配器通过 `ctx.get('reminisce').connect` 创建测试实例。QQ 创建、B 站改期、QQ 读取、预览、跨端取消均通过。卸载后在新进程中确认服务消失。 |
| C · 入口映射 | 使用 AstrBot 的身份、消息编号与文本提取函数，Hub 的校验与观察函数，以及 B 站 `ingestOwnerMessage` 处理合成输入。验证了撤权、同号去重、群聊、助手回声、分享卡片及伪造前缀。 |
| C · 锁等待时撤权 | 写入在锁上等待期间撤销账号，获取锁后拒绝入账，最终事项数为 0。 |

**范围**　C19 在同一进程中使用两个适配实例。C20 启动两个独立子进程，仅验证同一输入事件的写入去重。真实账号、正式接线、跨平台通知的唯一发送权及真实回执均未验收。宿主归纳角色、召回排序、全系统遗忘仍需另行处理。

**复现时注意**　初次 DSH 探针在改期语句中追加主题，随后又省略了“问我”。两种输入都未满足主动询问的条件。修正为“改到明天 15:00 问我”后预览通过。入口探针也修正了事件查找和计数基准。检查伪造前缀时应比较处理前后的事项数量，因为此前的转发附言可能已合法创建事项。详见[入口边界](adapters/whale01/README.md#转发边界)。

## 核心基线

以下是 0.1.0 的 23 项基线测试。[适配器测试](#适配器测试)另列。

| 编号 | 结果 | 核验内容 |
| --- | --- | --- |
| T01 | 通过 | QQ 建立，B 站补日期，QQ 读到相同 ID 的第 2 版 |
| T02 | 通过 | B 站保存后新 Node 进程首次从 QQ 读取 |
| T03 | 通过 | 同名未绑定、群聊、评论、未验证和网页入口均拒绝 |
| T04 | 通过 | 两端重载后主人为阿澄，鱼仍为小鲸，第三人不覆盖 |
| T05 | 通过 | 重复投递只建一条，两端并发只调用模拟发送器一次 |
| T06 | 通过 | 日期不明留空，改期后仅新时刻可预览 |
| T07 | 通过 | 另一端先报告结果或取消后，拦截旧草稿 |
| T08 | 通过 | 忙碌和冷却时不问，预览不计次，已问后接收结果 |
| T09 | 通过 | 换端、重载、改期后仍暂停，主动告知可结束 |
| T10 | 通过 | 超时后重载不重发，可核对并确认模拟回执 |
| T11 | 通过 | 忘掉后插件数据无主题，重放不复活，无关事项保留 |
| T12 | 通过 | 两场面试不合并，模糊结果先询问 |
| T13 | 通过 | 注入写入失败后不虚报成功，另一端无幽灵记录 |
| T14 | 通过 | 示例、玩笑、引文、网页和分享不创建事项 |
| T15 | 通过 | 面试开始不追问，规则或宿主标记的敏感事项静默 |
| T16 | 通过 | 游戏话题触发、暂停、恢复、更正、查询及旧版本拦截 |
| T17 | 通过 | 当地跨日、夏令时缺失与重复时刻、无效日期 |
| T18 | 通过 | 勿扰、每日上限、撤销绑定、关闭预览 |
| T19 | 通过 | 编辑使旧稿失效，确认未发后可再试 |
| T20 | 通过 | 迟到的更名、原事件不匹配、跨主人访问 |
| T21 | 通过 | 生成网页的脚本在模拟 DOM 中完成六步引导、试聊和重置 |
| T22 | 通过 | 核对包名、Cordis 配置、服务注册和网页标题 |
| T23 | 通过 | 独立入口与 DSH 服务共用一份数据，无公开发送方法 |

T21 使用模拟 DOM，未验证浏览器实际画面。发送回执均为模拟。

**接手位置。** 入口 index.js，语言规则 lib/language.js，共享逻辑 lib/reminisce.js，模拟回执 lib/simulation.js。适配时请参阅 [宿主接入指南](HANDOFF.md)。

## 适配器测试

在仓库根目录执行 `node --test`。未设置 `WHALE01_SOURCE` 时运行 23 项核心测试、14 项无需宿主的适配器测试和 10 项协调器测试，跳过 19 项宿主集成测试。跳过不代表通过。

| 组别 | 验证内容 |
| --- | --- |
| W01–W04 | 默认关闭、绑定输入类型、跨账号同号消息、单独撤权 |
| W05–W08 | 排队期间撤权与事件变化、QQ 来源冲突、B 站私聊权限、宿主暂停 |
| W09–W14 | 独立控制权限、明确目标和版本、撤权、清理回滚、索引修复、宿主主动联系限制与在途私信 |
| Q01–Q05 | 跨端争抢、重启、授权、过期和改期时的占位复核 |
| Q06–Q10 | 迟到回执、明确未发、共享预算、写失败、锁等待期间的输入快照 |
| C01–C05 | 双端读写、更正、独立进程读取、未绑定拒绝和角色隔离 |
| C06–C10 | 模拟发送、取消、暂停、插件范围遗忘和未知回执 |
| C11–C17 | 事务入口拒绝、去重、歧义、夏令时、权限开关和主人身份 |
| C18–C19 | 多个 QQ 账号共享同一用户的事项、两个实例并发处理同一事件 |

若要运行全部 66 项，准备可信的 `dsh-bili-whale` 1.1.0 源码副本，路径指向含 `tools/lib/life-store.mjs` 的根目录。测试使用虚构身份和临时存储，宿主模块会在本机执行。无需加载任何生产配置，也无需应用宿主补丁。

**macOS / Linux**

```sh
WHALE01_SOURCE=/path/to/dsh-bili-whale node --test
```

**Windows PowerShell**

```powershell
$previous = $env:WHALE01_SOURCE
try {
  $env:WHALE01_SOURCE = 'C:\Dev\dsh-bili-whale'
  node --test
  if ($LASTEXITCODE -ne 0) { throw 'Host tests failed' }
  1..3 | ForEach-Object {
    node integration/check-processes.mjs
    if ($LASTEXITCODE -ne 0) { throw "C20 run $_ failed" }
    node integration/check-coordination.mjs
    if ($LASTEXITCODE -ne 0) { throw "C21 run $_ failed" }
  }
} finally {
  $env:WHALE01_SOURCE = $previous
}
```

### 复跑 C20 与 C21

[双进程探针](integration/check-processes.mjs) 随第二轮测试包单独分发，现收录在仓库中。它与 [C21](integration/check-coordination.mjs) 均独立运行。执行前确认宿主测试摘要为 66 通过、0 跳过、0 失败。上方 PowerShell 示例包含三次独立运行。macOS / Linux 可以在仓库根目录运行以下命令。

```sh
(
  set -e
  export WHALE01_SOURCE=/path/to/dsh-bili-whale
  for run in 1 2 3; do
    node integration/check-processes.mjs
    node integration/check-coordination.mjs
  done
)
```

每轮使用新的临时库。记录操作系统、锁文件摘要及退出码，两个探针的三次运行都应退出 0。C21 输出见上方，C20 的结果如下。

```text
C20 PASS | workers=2 open=1 duplicate=1 items=1 revision=1
```

Windows 报告中的原生锁文件 `tools/lib/process-lock.mjs` SHA-256 为 `63ea2193a68cc4d278ea7f00816817f1a016f2a0f284a9c66504596b5ed20506`。核对测试副本和目标宿主源码是否一致。此前 macOS 沙箱复测用临时目录锁替代了回环端口锁，该结果只用于验证逻辑。Windows 原生锁结论来自独立的 Windows 验收。
