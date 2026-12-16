# 田水智联 FieldWater IoT

线上目录为 `/srv/field`。站点 https://field.lansensecloud.cn 使用独立 Nginx 虚拟主机、管理员登录和 HTTPS。程序仅在 127.0.0.1:3181 监听。站点账号读取独立登录文件中的 username 字段，旧文件缺少该字段时兼容 admin。登录会话为 8 小时，服务重启会清除会话。登录密码以 scrypt 校验值保存。登录接口由 Nginx 按来源限速。单管理员的操作记录只追溯账户，不能区分共享同一账户的操作者。

- `releases/<commit>` 保存以 GitHub main 提交打包的后端和已构建静态页面。`current` 指向活动版本，`source` 指向对应源码。正式包不含本地演示入口、测试数据库和设备密码。
- `shared/data` 为业务库，`shared/private` 为登录校验值、独立订阅密码及回环证书，`shared/broker` 为独立 Mosquitto 实例的 TLS、ACL 和持久会话。独立设备凭据在 root 私有目录 `shared/gateways`。流量计组使用独立文件 `shared/private/flow-group`。
- `ops` 存放配置及运维命令。`logs` 存放站点访问与错误日志，使用系统日志轮转。服务日志由 `journalctl -u field -u field-mqtt` 查看。Nginx 配置文件为 `/etc/nginx/conf.d/field-http.conf` 和 `field-https.conf`。
- 系统 Node.js 22、Mosquitto 2.0.23、Nginx 与 Certbot 提供运行环境。TLS 证书由本站的 HTTP-01 webroot 验证，续期钩子 `/etc/letsencrypt/renewal-hooks/deploy/field` 只处理本站证书。回环订阅端使用独立固定证书，轮换时同时更新订阅端信任文件并重启两个 field 服务。

## 网站账号轮换

使用 `node backend/scripts/create-login.js 账号名` 从标准输入读取 20 到 256 个字符的独立密码。将输出直接重定向到私有临时文件，账号可使用字母、数字、点、连字符和下划线。仅把账号和校验材料通过受保护的通道送到服务器，原子替换 `shared/private/login.json`，属主 root，属组 fieldwater，权限 0640。重启 field 并验证新登录、旧账号拒绝及 MQTT 订阅。网站登录与仪器认证彼此独立。

## 高德地图

为 FieldWater 单独申请的 JS API 配置保存在 `shared/private/amap.json`，属主 root、属组 fieldwater、权限 0640。服务通过 `FIELDWATER_AMAP_FILE` 读取。JSON 的 `jsKey` 供登录后加载浏览器 SDK，`securityCode` 仅由本站固定上游代理使用。Nginx 为高德 SDK 开放必要的脚本、图块和连接来源，私有密钥不进入源码或前端构建。更新前验证样式、GCJ-02 点位和 WGS84 转换。

场地不预设实际坐标。后续有效 MQTT 报文中的位置按当前仪器和安装时段显示。单个网关位置不能确定田块尺寸和方向，图形叠加仍按实际设计核准。

## 设备开户

按 `docs/MQTT_PROTOCOL.md` 核准实际任务、档案与安装记录。手工建档时使用 `sudo /srv/field/ops/enroll-gateway 网关编号` 为已登记网关签发独立密码和精确主题权限。MQTTS 设备端口为 8885，订阅端仅回环 1885。开户前核对云防火墙入站来源，按实际需要放行。网站通过 443 访问。设备凭据与网站账号分开管理。已有身份不会被脚本覆盖。修改或撤销 ACL 前备份认证文件，重载并验证是否已阻止已有连接。硬件联调须另行安排。

## 发布和回退

首页和深链接的 HTML 使用 `no-store`，避免发布后继续引用过期文件。每次切换 `current` 前（包括回退），以 root 运行 `/srv/field/ops/retain-assets`，将当前版本带哈希的 JS、CSS 留在 `shared/public/assets`。同名不同内容时停止发布。Nginx 先查活动版本，再查留存资源。此目录只放已公开的构建资源，不放源码、配置或数据。切换后检查首页和深链接的缓存头、旧入口及田块图脚本和样式返回 200，未发布的资源返回 404。

确认本地 main 已推送并核对 SHA，运行后端和浏览器测试，构建前端。用 git archive 从同一提交导出源码，保留锁文件，按目标 Linux 的 Node 版本执行 npm ci 和原生模块验证。每个版本使用独立 release 目录。首次上线先准备独立服务用户、SQLite 目录、访问校验文件、MQTT TLS 与 ACL。Nginx HTTP 站点提供 `shared/acme`，先签发域名证书再配置 HTTPS。变更前检查目标路径，先执行 nginx -t 再 reload。

后续发布先按 BACKUP.md 验证独立备份。记录当前链接，将新链接原子切换到新 release 后重启 field。验证 HTTPS、未登录访问限制、登录和 MQTT 订阅。若失败，将 current 指回上个兼容版本并重启 field，数据库恢复只能写入新路径。应用更新无需重启其他项目。停用时只禁用 field、field-mqtt 和本站 Nginx 配置及证书钩子，保留独立业务库和备份。

### 流量计总组自动开户

正式站点开启 MQTT 时，使用本站独立的 systemd 套接字。先备份数据库、开户脚本和本站设备认证文件。确认 `shared/broker/devices.passwd` 和 `shared/broker/devices.acl` 已存在且属于 root:fieldbroker、权限 0640。准备 root 专用的 `/srv/field/shared/gateways` 目录，权限 0700。安装本目录下的 `enroll-gateway` 到 `/srv/field/ops/`，由 root 持有且仅 root 可写。安装 `field-enroll.socket`、`field-enroll@.service` 到 `/etc/systemd/system/`，执行 `systemctl daemon-reload` 和 `systemctl enable --now field-enroll.socket`。API 用户无需 sudo 或访问认证文件。

在全新站点生成本组专用的 24 字节随机密码，保存为一行 48 个小写十六进制字符，末尾换行。路径为 `/srv/field/shared/private/flow-group`，root:fieldwater 持有，权限 0640。不得覆盖现存文件。迁移已有单台本站设备时，先核对原账号、仪表和独立密码文件，再由管理员在服务器内沿用该密码，标记该条登记的 `group_code` 为 `flow` 并审计。多个独立旧密码不能直接合并。不得读取或复用其他项目凭据。

登录用户在本站添加流量计后，API 只向本机套接字提交 IMEI。工作进程降权核对登记与档案，串行计算不同的加盐密码哈希，追加该 IMEI 的 up 写权限和 down 读权限，重载 field-mqtt。重载命令失败时回退本次文件变更。套接字仅返回状态，设备登记与详情不返回组密码。仅本站管理员在“高级维护 → MQTT 配置”中主动获取组密码时通过同源 POST 返回，记录审计，不缓存。可访问组密码的人员应视为本组受信管理员。

更新本站专属 bridge.acl，让订阅进程能向 down 发送固定查询。首次启用前核对设备侧分组、证书、网络与串口。新站点默认仅接受登录用户的单次查询。管理员在总组页面保存分钟数后按计划采集。回退前暂停采集，备份新旧认证文件，保留已有设备身份，勿用旧认证文件覆盖新开户记录。

管理版本的发布包必须包含 `hardware/yinerda/fieldwater-flow-management.lua`。由登录后的下载端点读取，无需放入公开静态目录。升级网站无需改动 MQTT 凭据、ACL、监听或现场任务。管理流程和回退见 `docs/FLOW_ONBOARDING.md`。

### 未使用流量计撤销

同步更新 `ops/enroll-gateway` 前备份原脚本、本站设备账号与 ACL。原有 15 位 IMEI 开户请求保持兼容。撤销请求为减号加 15 位 IMEI，仍只允许通过本站本机套接字处理。工作进程持有同一把开户锁，独立校验撤销审计、数据库视图、自动开户回执以及唯一且精确的权限块。仅重载 field-mqtt，重载命令失败会恢复文件。原有单机凭据不在可撤销范围。发布后只在隔离环境测试撤销，禁止拿现场设备做删除测试。

### 雨量计独立开户

发布前备份验证业务库、开户脚本、本站认证及 ACL。以 root 在 `shared/private/rain-group` 独立生成 24 字节随机密码，格式和权限同流量计组，不覆盖、不复用。更新 `ops/enroll-gateway` 后再切换应用。仅从已核实的数据库关联、仪器类型和最新协议档案确定密码文件，套接字仍只传 IMEI。签发回执为 `shared/gateways/.rain-<IMEI>`，不允许用流量计回执确认雨量计开户。只授权读自己的 down 和写自己的 up。参见[雨量计透传](../../docs/MQTT_PROTOCOL.md#雨量计透传)。回退时先暂停雨量计轮询，保留账户、数据和迁移记录。

### 永久删除与接入撤销

迁移 19 发布前备份业务库、本站开户脚本、接入认证文件、ACL 和签发回执。同步安装本目录的 `enroll-gateway`，保持 root 持有，仅 root 可写。套接字沿用原开户和误登记撤销请求，永久删除请求使用感叹号加网关编号。工作进程比对当前登记、网关、回执和完整的本站主题权限块。只撤销目标独占身份，失败时保留业务数据。应用升级不会执行删除。实际删除需另有明确的设备范围。
