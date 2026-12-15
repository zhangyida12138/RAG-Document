# 微信、飞书和手机号登录

适用于当前单实例 MySQL 部署。运行 `npm run migrate` 创建登录身份表。配置项见根目录 `.env.example`，只在服务端填写，重启服务生效。

1. 创建 Twilio Verify 服务，确认已开通目标国家或地区的短信发送权限，填写 `TWILIO_ACCOUNT_SID`、`TWILIO_AUTH_TOKEN` 和 `TWILIO_VERIFY_SERVICE_SID`。真实短信会产生费用。
2. 设置 `AUTH_PUBLIC_ORIGIN` 为用户实际访问的站点根地址，例如 `https://notes.example.com`，并将这个地址加入 `ALLOWED_ORIGINS`。生产环境启用 HTTPS 和 `COOKIE_SECURE=true`。登录发起和回调需使用同一站点。
3. 微信开放平台使用网站应用，配置授权回调域名为站点域名，填写 `WECHAT_APP_ID` 和 `WECHAT_APP_SECRET`。回调为 `https://notes.example.com/login?provider=wechat`。
4. 飞书开放平台配置重定向地址 `https://notes.example.com/login?provider=feishu`，开通获取用户基本信息所需权限，填写 `FEISHU_APP_ID` 和 `FEISHU_APP_SECRET`。将示例域名替换为实际域名。

## 账号关联

- 已有邮箱用户先用邮箱登录，进入“设置 → 绑定手机号”。绑定前直接使用未关联的手机号登录会新建账号，系统不会自动搬迁两份已有笔记。
- 国内 11 位号码按 +86 处理，境外号码使用带国际区号的格式。手机首次登录或首次授权微信、飞书后需要短信验证。已关联的第三方身份下次授权可直接登录。
- 同一已验证号码对应一个用户，每个用户各可绑定一个微信和一个飞书身份。出现冲突时拒绝覆盖。停用的账号无法登录。
- 新建手机用户使用随机内部地址（以 `@phone.invalid` 结尾），不代表已验证的邮箱。手机号及第三方标识保存在 MySQL 的 login_identities 表，验证码由短信服务核验。
- 授权状态保存在当前进程中，有效期 10 分钟。重启后需重新授权。未配置短信服务时保留邮箱登录，其他入口禁用。

## 验证

在本机 Compose 数据库运行 `node --env-file=.env apps/server/test/identity.integration.ts`。测试使用临时账号，模拟第三方网络响应，不发送真实短信。接入正式凭据后还需用真实账号分别验证回调和短信送达。
