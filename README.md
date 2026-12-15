# 田水智联 FieldWater IoT

面向农田灌溉试验和水量监测的独立物联网平台。**业务库只管理实际仪器数据，没有实测数据就显示空状态。** 正式入口为 [field.lansensecloud.cn](https://field.lansensecloud.cn/)。平台提供 MQTT 接收和登录保护，真实 DTU 需另行登记、发放凭据并核实实际协议。

正式仓库：[zhangsxphd/FieldWater-IoT](https://github.com/zhangsxphd/FieldWater-IoT)。仅保留 `main`，每个开发批次测试后提交并推送，不强推、不重写历史。

## 从登记到科研导出

1. **设备管理** 中点击[添加仪器](https://field.lansensecloud.cn/devices?add=1)，填仪器编号和 IMEI。单表直接关联，多个仪器共用 DTU 可选“关联已有网关”。
2. 在**高级维护 → 协议档案**建立不可覆盖的协议/指标档案版本，分别定义指标单位、语义、必需性与时效。未知信息留空或标为待核实，登记不等于通过验证。
3. **试验管理**：建立试验、小区、处理及安装履历。在[田块图](docs/FIELD_MAP.md)中可按米绘制、拖动改形、批量排列小区并标记设施与仪器。分配仪器时自动生成履历，勾选调区后同时结束旧安装并新增安装；旧数据按当时采集时间归属，设备时间缺失则保持未知。
4. **接收诊断**：独立 MQTT 服务验证身份与 Topic 权限，订阅端核对网关、仪器和指标档案。原始字节优先保存，一份报文可关联多个指标；失败、重复、冲突、版本快照均可追溯。
5. 在**监测数据**选择仪器、指标、单位及时间口径，可按试验/小区筛选。统计覆盖完整范围，图表最多展示 500 条，历史每页 25 条。
6. **告警管理**：由实际通信、逐指标时效和质量触发本地告警；人工确认和实际恢复分开记录，恢复必须有对应指标的新证据。
7. **导出与复核**：CSV 包含时间、质量、版本和试验归属；JSON 同时包含数据、查询口径、统计方法及数据校验值。

一个指标更新不会把同网关其他仪器或其他指标自动判为正常。未知语义、累计读数及时段增量不计算算术均值或派生总量；当前不计算日降雨量、雨强或灌溉累计用水量。

## 云端运行

- 使用独立账号登录，进入“高级维护 → MQTT 配置”管理采集策略，在“接收诊断”查看最近报文。[银尔达 D100L1 流量计总组](docs/FLOW_ONBOARDING.md)和[雨量计总组](docs/MQTT_PROTOCOL.md#雨量计透传)分别建档，按 IMEI 授权，组密码和采集周期独立。其他协议按实际资料建档，由管理员开户。通用解析器版本为 `fieldwater-json-v1`。已核准的纯水位任务可选择 `water_mqtt_candidate`。
- 服务器目录为 `/srv/field`。Nginx 提供 HTTPS，Fastify 仅绑定回环地址。独立 Mosquitto 使用 TLS、QoS 1、持久会话及按网关授权的 Topic。站点和设备使用各自的身份。部署与回退见[运行说明](infra/field/PROJECT.md)，主题、消息和验证边界见 [MQTT 协议](docs/MQTT_PROTOCOL.md)。
- 运行集成测试需要 OpenSSL、mosquitto_passwd 和 Mosquitto。非 root 用户执行 `node backend/scripts/check-mqtt.mjs`，可用 `MOSQUITTO_BIN` 指定可执行文件。测试只在临时回环端口和内存 SQLite 上运行。

## 本地启动

需要 Node.js 24、npm。实际本地项目路径：`/Users/zhangshuxuan/本地文稿/Project/FieldWater-IoT`。

```sh
cd /Users/zhangshuxuan/本地文稿/Project/FieldWater-IoT
npm ci --prefix backend
npm ci --prefix frontend
npm start --prefix backend
```

另开终端：

```sh
cd /Users/zhangshuxuan/本地文稿/Project/FieldWater-IoT
npm run dev --prefix frontend
```

前端 [http://127.0.0.1:5181](http://127.0.0.1:5181)，后端 [健康检查](http://127.0.0.1:3181/api/health)。两个服务仅绑定本机；按 Ctrl+C 停止。不复用 LanSense 的端口、环境、数据库、源码或服务配置。

默认数据库 `backend/data/fieldwater.sqlite`（上述 npm 启动方式）；可用 `FIELDWATER_DB` 指定本项目独立路径。首次运行只建表，不填入任何网关、仪器或测量。**升级有实际数据的数据库前，先执行并验证[备份与恢复](docs/BACKUP.md)。** 自动化测试仅使用隔离数据库。

## 本地演示模式

安装上述前后端依赖后，在项目根目录运行以下命令。

```sh
npm run demo --prefix frontend
```

打开[本地演示平台](http://127.0.0.1:5182/)。演示进程在同一端口提供页面和 API，独立使用内存 SQLite。正式平台可同时运行。所有页面的顶栏显示“演示模式”，关闭进程即清空本次操作。

- 从首页打开[田块图演示](http://127.0.0.1:5182/research/map/demo-irrigation)，点「编辑田块」后可拖动 A03、拉动角点和编辑设施。
- 首页点击「回放灌溉」查看示例过程。点击田块筛选水位和流量，切换「田块对照」横向比较。全场雨量按试验共用，点击「趋势」可进入历史数据和导出。
- 首页点击「标位置」登记高德坐标，详见[场地位置和可选底图配置](docs/FIELD_MAP.md#标记场地和高德底图)。
- 在“试验管理”查看观测田 A、进水口与三台仪器的安装记录。流量计有瞬时和累计两项读数，雨量示值的累计或时段含义保留为未知。
- 点击“练习雨量告警处置”，查看异常样本的原始证据并填写确认说明。点击“补入有效雨量样本”可观察基于新证据的恢复，点击“再次演练异常”可开启下一次练习。场景时钟随补入样本推进，在两次操作间暂停。
- 示例报文和测量的来源均为 `demo`。CSV、JSON 下载文件名含 `fieldwater-demo`，JSON 清单记录 `data_mode: demo`。硬件联调仍需实际设备和厂家资料。

## 验证

```sh
node scripts/check-repository.mjs
npm test --prefix backend
npm run build --prefix frontend
npm run test:e2e --prefix frontend
```

浏览器测试默认使用本机 Google Chrome，可用 `CHROME_PATH` 指定可执行文件。测试自行构建前端，创建临时 SQLite，并由操作系统分配独立的本机端口，可与日常开发服务同时运行。Linux CI 安装 Playwright Chromium，以 `CI=true` 运行相同流程。每次推送 main 后 GitHub Actions 自动检查锁文件安装、仓库文件、后端、构建和浏览器流程，实际状态查看 [Actions](https://github.com/zhangsxphd/FieldWater-IoT/actions)。

测试记录见 [TESTING.md](docs/TESTING.md)。正式流程和演示流程使用各自的隔离测试库。浏览器回归覆盖演示标识、三个指标入口、两种标注来源的导出，以及告警确认、恢复和再次演练。

## 当前边界

- 已实现本地档案、版本化多指标接收内核、双时间口径查询、完整范围统计、试验安装履历、证据驱动告警、操作审计及安全备份恢复。
- 公网模式要求 HTTPS 来源和独立登录校验文件。单管理员会话有效期 8 小时。生产服务启动时必须配置 `FIELDWATER_PUBLIC_ORIGIN` 和 `FIELDWATER_LOGIN_FILE`，缺失会拒绝启动。
- 操作审计中的 `local_operator` 为通用操作员标记，无法区分共用同一账号的人员。
- 雨量 CRC/请求上下文算法经过独立向量测试，厂家完整手册仍缺失。流量计只读依据见总组接入说明，本站真机接入待核实。
- 不覆盖旧解析结果，不自动重解析，不实施控制命令、外部告警通知或云部署。

## 目录与文档

```text
backend/src/          数据迁移、接收、档案、状态、查询、告警、试验、审计与测试
backend/demo/         内存演示场景与隔离测试
backend/scripts/      备份恢复、登录校验文件生成和独立 MQTT 测试
infra/field/          服务器运行配置和设备开户脚本
frontend/src/         React 页面、公共组件和样式
frontend/scripts/     独立本地预览与演示入口
scripts/              仓库文件与凭据模式检查
tests/               隔离浏览器工作流
.github/workflows/    main 自动验证
docs/                架构、操作流程、数据结构、硬件及测试说明
```

- [架构与边界](docs/ARCHITECTURE.md)
- [完整操作流程](docs/WORKFLOWS.md)
- [数据库与 API](docs/DATABASE.md)
- [备份恢复](docs/BACKUP.md)
- [开发批次记录](docs/DEVELOPMENT_LOG.md)
- [真实数据政策](docs/REAL_DATA_POLICY.md)
- [硬件协议待核实事项](docs/HARDWARE_PROTOCOLS.md)
- [接入安全设计](docs/SECURE_INGESTION.md)
- [LanSense 复用审计](docs/REUSE_AUDIT.md)
