# Changelog

## Unreleased · 牵挂

- 新增按需导入的 `dsh-reminisce/adapters/whale01`。在现有 lifeStore 事务内保存跨端事项，读写和定时预览默认关闭。
- 独立验证每次私聊身份，隔离不同绑定账号的消息编号。等到事务取得锁后复核事件与绑定，拒绝来源冲突、撤销绑定及非私聊输入。
- 新增 8 项适配器契约测试、19 项可选宿主集成测试。未启用真实平台发送，未修改宿主归纳和召回逻辑。

The optional lifeStore adapter now scopes access and replay protection to the original private sender. Both intake and scheduled previews are opt-in. Host integrations use synthetic data. No live transport or host patch is included.
