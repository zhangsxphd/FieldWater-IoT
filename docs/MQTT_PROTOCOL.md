# FieldWater MQTT 接入

设计参考 LanSenseCloud 的 `ops/mqtt-water/lansense-bridge.js`、`lansense-adapter.js` 和纯水位任务。FieldWater 使用独立的 Mosquitto 实例、账号、Topic、SQLite 与订阅进程。流量计与雨量计独立分组，仪表采集仅发送固定只读查询。其余设备保持接收模式。现有 LanSense 设备继续连接原服务，不能直接转用其凭据。

## 登记顺序

1. 在“设备管理 → 添加仪器”提交仪器编号和 IMEI，即可匹配或新建 MQTT 网关。网关编号为设备登录名。手动接入也可以选择已有网关。
2. [银尔达电磁流量计总组](FLOW_ONBOARDING.md)与[雨量计总组](#雨量计透传)分别自动建立只读联调档案并在正式站点申请账号。其他仪器请按实际资料在仪器详情建立协议档案，明确代码、单位、语义和必需指标，管理员核对后为网关开户。
3. 设备使用 MQTT 3.1.1、TLS 和上行 QoS 1。流量计、雨量计按 IMEI 使用独立用户名和各自分组的密码，其他类型独立配置。订阅端使用持久会话，每次连接核对 SUBACK。Broker 禁用 retain，使用用户名覆盖客户端 ID，ACL 按 IMEI 限制权限，新开通的总组仪器仅写自己的 up 并读自己的 down。不得发送真实密码到诊断接口。
4. 通过“接收诊断”核对原文、主题、消息编号、质量和解析版本。判断网关通信与仪器数据时效需分别设置超时。设备未连接时不会生成在线记录。

## 主题与格式

前缀为 `fieldwater/v1/gateways/{gateway_id}/`。最大 MQTT 包为 16 KiB，包含协议开销。流量计、雨量计总组使用二进制 RTU 帧。其余数据使用原始 UTF-8 JSON，遗嘱可用纯文本 `offline`。

| 后缀 | 说明 |
|---|---|
| `telemetry` | 通用仪器归一化数据，解析器版本 `fieldwater-json-v1` |
| `up` | 按已登记的总组关系接收流量计或雨量计 RTU 回复，其他网关沿用纯水位 JSON 任务 |
| `down` | 流量计与雨量计分组只读查询，另有流量计专用 DTU 管理，非保留，瞬时发送 QoS 0，离线不排队 |
| `status` | 新鲜心跳、上线状态、异常断线遗嘱 |

通用报文必须包含 `protocol_version="1.0"`、与主题一致的 `gateway_id`、已登记的 `sensor_id` 和 `sensor_type`、`source="device"`、`test_mode=false`、`profile_version`、网关内唯一的字符串 `message_id`、非负安全整数 `sequence`。可选 `device_timestamp` 必须为带时区的 ISO 时间，缺失时采集时间保持为空，按接收时间可查，不推定试验归属。`payload.measurements` 为 1–64 项，字段为 `measurement_code`、`unit`、有限数字 `value` 和 `value_quality`。网关适配器负责依据实机资料判定有效性。仅 `valid` 可进入有效测量，缺失或不明的质量为未核实。平台检查当前档案、单位、必需项、重复项和时间。仪器应使用各自经验证的转换，不在平台猜测寄存器或倍率。

纯水位兼容报文必须是 `schema_version=2`、`type=report`、`task_version=water_mqtt_candidate`、`test_mode=false`。15 位 `imei` 对应网关，须唯一关联一台水位计。当前档案解析器必须为该任务名，单指标 `water_level_mm`、单位 `mm`、语义 `instantaneous`。校验 Unix 秒 `timestamp`、`report_sequence`、`water_4_20ma_status=ok`、电流 `water_current_ma` 在 3.8–20.8 mA 之间及 `water_current_sample_count` 至少 5 次。以上仅适用于该电流型任务，不据此认定 D100L-Ym2、D100L2-Ym2 或 RS485 水位计协议相同。原任务无可靠消息编号时保留每次上报，不能仅靠序号去重。命令关联号 `msgid` 不充当遥测唯一编号。

状态 JSON 使用 `protocol_version="1.0"`、`gateway_id`、`status=online|heartbeat|offline` 和 `device_timestamp`。兼容水位任务的 `type=ready`、`imei`、`task_version` 与 Unix 秒 `timestamp`。偏离接收时间超过 75 秒的状态只作诊断。Broker ACL 是身份绑定前提，报文自述不构成认证。

## 可选设备位置

通用遥测可以附带顶层 `location` 对象。字段 `longitude`、`latitude` 使用数字，`coordinate_system` 明确为 `GCJ-02` 或 `WGS84`，`quality` 为 `valid`。只读取已验证身份、通过协议解析且设备时间有效的原文，不采用测试、重复、冲突和超出当前安装时段的坐标。坐标无效时仍可处理合规测量，原始坐标随原文保留。

首页按当前试验、仪器和安装时段读取最后有效上报位置。WGS84 使用从 LanSense 独立复用的转换算法转为 GCJ-02 展示，原始坐标保持不变。没有设备坐标时位置保持为空。网关坐标用于辨认仪器所在位置，不用一个定位点推算田块轮廓或朝向。各仪器独立标点，不对坐标求平均。实际设备报文适配须按实机输出核准，本结构不声称 DTU 已实现定位。

## 可靠性边界

每条 MQTT 投递在事务中写入原文、传输元数据、通信事件与解析结果。拒绝、无效、重复与冲突仍可追溯。SQLite 写入异常会中断订阅连接，阻止本次 PUBACK，使持久会话可重投。报文被 Broker 接收、订阅端保存和仪器测量有效是三个不同事件。离线队列和磁盘容量有限，网关补传和断电恢复仍需实机联调。诊断中的通道状态只表示订阅进程和 Broker 的连接状态。

## 电磁流量计联调

在 telemetry 上增加明确选用的 [D100L1 只读任务](FLOW_ONBOARDING.md)，要求档案和任务都指定 `fieldwater-flow-rtu-v1`。仅接收包含两组原始请求与回复的任务封装，不接收无请求上下文的裸帧作为流量测量。解析结果供接收诊断使用，不进入正常统计。原有通用 JSON 和纯水位任务保持独立。

## 流量计透传

[总组接入](FLOW_ONBOARDING.md)采用固定的站号和两个只读请求。服务每次恢复订阅后等待 8 秒，再向已登记成员发送查询。每台表同时最多一个在途请求，8 秒超时。第一帧校验成功后保留至少 1.5 秒静默期再查正向累计量。掉线、超时、DUP、保留、无匹配请求或额外回复均中止本轮。功能码 03 回复没有事务号和寄存器地址，不能完全排除未标记且恰在下一请求窗口内到达的旧回复。因此只允许独占串口，数据仅供联调，不作为已核实的测量。无原始采集时间时不得将接收时间写成设备时间。

## 雨量计透传

适用于每台银尔达 DTU 独占一台山东塞恩 SN-YL-N01-3006。依据用户提供的 Ver 2.0 说明书第 4 章，默认站号 1、4800、8N1，03 读取 0000H 一个寄存器。回复数据为大端无符号整数除以 10，单位 mm。翻斗分辨率不重复参与换算。

1. 在[雨量计总组](https://field.lansensecloud.cn/devices?tab=groups&group=rain)获取独立密码。网络通道 1 绑定 RS485，MQTT 3.1.1，服务器 `field.lansensecloud.cn`，端口 `8885`，有证书加密，TLS 1.2 强制校验，使用匹配的 CA。客户端 ID 默认 IMEI，用户名 `${IMEI}`，心跳 60 秒。订阅 `fieldwater/v1/gateways/${IMEI}/down`，发布 `fieldwater/v1/gateways/${IMEI}/up`，两项 QoS 1。离线自动销毁，不保留、不发注册信息、不设遗嘱。打包 80 ms，EN 延迟 0，关闭自动轮询、任务与通用远程控制。勿安装流量计任务。
2. 在[添加仪器](https://field.lansensecloud.cn/devices?add=1&group=rain)选择雨量计总组，填写仪器编号和 IMEI。只对已授权、档案匹配且独占的设备发起查询。分组可设 1 至 1440 分钟，安装时默认暂停。实时监测选择该仪器后点击查询会发起新一轮读取。
3. `rain-01` 档案使用 `fieldwater-rain-rtu-v1`，只允许 `01 03 00 00 00 01 84 0A`。启动及超时后等待 8 秒，回复后至少静默 1.5 秒。每个 IMEI 同时只等一个回复。保留原文、请求与解析状态，拒绝迟到、重复标记、保留或未匹配的回复。无事务号，无法完全排除未标记的重发。仪表总雨量以待核实读数展示，采集时间为空，不纳入常规统计与试验归属。设备复位、溢出和累计起点尚需核实，不清零，不差分，不推算雨强。

## 可选 DTU 管理

[现场同步说明](FLOW_ONBOARDING.md#可选设备管理任务-fw-dtu-1)。原上下行主题不变。管理任务以 ASCII 前缀 `FW1:` 与二进制 RTU 分流，后接版本化 JSON。按 MQTT 身份绑定 IMEI，接收非保留 QoS 1 的状态，独立保留原文和接收时间。状态包不参与流量配对。控制仅使用登录后的同源接口，须有新鲜状态。服务器按当前启动编号、设备、随机操作编号和 30 秒有效期构造限定指令，仅支持状态查询、重启与设置自动重启间隔。发送使用 QoS 0、不保留、不重投。重启类操作三分钟内不可重复。共享组密码不能防止持有者冒用另一 IMEI 上报状态，应限制接触范围。仅服务器可以向下行主题发布。无通用透传命令接口。
