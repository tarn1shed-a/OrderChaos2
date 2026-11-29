# 普通动作的网页显示时钟

2026-11-29：P2自建网页会话、显示调度与恢复合同已部署Railway，部署 `e922f0cf-d13c-4606-b17e-ff6ab0d7cbd0` 状态SUCCESS，运行代码 `f8d13c7`；CI修复提交 `7f46849` 的[237步检查全部通过](https://github.com/tarn1shed-a/OrderChaos2/actions/runs/46236455917)。线上功能验收通过，20Hz步频目标未达；以下先保留本地隔离结果，再列线上实测。原189个执行文件未改，未知规则不补；显示推进只消费实际成功操作与已核资源绑定，不等待原Android框架完整复刻。

部署核对确认197个Python文件、42项交付支持、9个原动作bank和全部公开mjs与验收版一致。首次上传遇413后，复用既有XZ无损运输，重建后403个镜像交付文件逐项匹配。线上实玩开始前，既有23个角色记录、10个任务角色记录及2个存档文件逐字节不变；线上实玩使用新QA角色，既有角色未登录。

线上两名新建HumanF角色的入图、走跳、任务簿及10秒断网重连通过，已有角色未登录；但120秒各只收到2194条连续state。服务器serverTime/tick均值18.27287Hz，全部完整10秒窗口最低17.1Hz，未达均值≥19.8、窗口≥19的目标；接收窗口最低17.0/17.1Hz。服务器自身步频已下降，不能只归因于WAN接收抖动。骨骼属性实际变化约55.39–55.47次/秒，未称线上60Hz。线上验收后，原23个角色与10个任务角色记录哈希仍未变；两个新QA角色通过现有API创建并删除，新增ledger行及删除归档保留，没有直接改store。此前本地19.99Hz/窗口19.8Hz来自kevin旧兼容+HumanF/test12组合，与线上双HumanF负载不同，不能作为后者的性能通过结论。

线上功能和性能依据为同一P2目录 `online-v2/results/online-v2-2026-11-29T072653888Z-e4dd6114/{functional-and-bones-review,sliding-windows-review}.json`。

本地正式六项Native配置、1GB/2CPU的kevin旧兼容+HumanF/test12两人300秒长测中，HumanF的test12在两个独立Chrome里实际骨骼F32属性分别变化约59.18/59.20次/秒，normal回退0；这区别于仅统计rAF调用。kevin保持旧兼容动画分支，不能算作新normal接线成果。ElfF own8已实际入图/走跳，但非空marker切面继续回落服务器权威姿态，未宣称该分支或全部体型60Hz。

同轮两页真实state均值约19.99次/秒；接收时间与serverTime/tick两口径的全部完整10秒滑动窗口最低均为198个连续tick，即19.8次/秒。通过用户要求的均值≥19.8、完整窗口≥19目标，未达到每窗严格20Hz。正式配置的新461隔离资料集另经原UI接取、采集30秒断网/刷新、走跳30秒断网、四物收集/两阶段交回及领奖刷新7项通过；刷新前后任务与奖励snapshot相同，没有重复奖励。此前独立Chrome的1/10/30秒断网与三种活动刷新12项记录仍单独保留，不扩大为全部正式配置组合。

仍有三个明确边界：原5ms真实业务触发未闭合；落地收势期间快速再次起跳仍可能被原资格拒绝；首次冷加载仍有约13秒级停顿并触发过一次保护重连。长测期间两页连接代次保持、无close，不能据此称首次冷加载零停顿。上述本地验收只操作隔离副本，生产存档写入0；线上功能通过与性能未达分别记录。208/227及旧自动续跑暂停保持。

整链依据为私有 `analysis/raw/p2-own-framework-20261129-v1/browser/formal-recovery-review.json`、`matrix-review.json` 及 `results/run-bare-prodoptions-300s/{final-review,sliding-windows-review}.json`；滑动窗核查覆盖全部断点与右极限，未调整原时间戳。部署与运输依据另见同一P2目录的 `production-release-verification.json`、`xz-transport-v1/`。当前范围总览见[新角色逐显示帧接线](PLAYER_NORMAL_DISPLAY.md)。

`deploy/source_normal_clock.mjs` 接收现有服务器完整成功 normal operation 后的 `sourceNormalDisplay`，输出既有 `createNormalPoseSampler` 所需的显式时间输入。它与 `source_actor_lifecycle.mjs` 的连接/演员生命周期配合，不创建第二条游戏更新循环，也不提供 nativeReady。

网页自身的 rAF 负责传入实际帧间隔。每个浏览器演员持有自己的 opaque `actorEpoch`，例如一个独立类实例；这只是网页所有权标记。模块将帧间隔累计到整毫秒，把同一个整数毫秒交给原 scalar clock 和原 blend 方法，余下小数保留在网页局部累计器里。该累计器不写原 clock carry，不使用固定1/60，也不等待原Android 5ms模式或旧登录协议。

```js
const actorEpoch = new (class {})();
const normal = createSourceNormalClock({ expected, actorEpoch });
normal.accept(sourceNormalDisplay, { actorEpoch });
const projection = normal.advance(actualRafDeltaMs, { actorEpoch });
if (projection.projected) {
  const properties = sampler.sample(projection.sampleInput);
  // Apply these properties through the existing body/rig binding.
}
```

`expected` 来自已核 bank/binding，包含 bodyKey、bindingId、motionSHA256。采样器另外按自己的契约校验原animation和mask身份。clock只输出时间与权重，不猜cached/direct composition分支；当前安装的server normal sampler使用direct分支，其四个实际HumanF切面已对照1928个属性F32全部相同。原cached数学也作为独立共享模块提供，须由实际对应构造路径的消费者选择。

新lifetime清掉旧局部时间；同lifetime中operationSequence相同或更旧的包不会重锚。新的真实operation可把显示更正到权威clock和blend值。接收时间只用于当前网页调度组织，不解释为原服务器动作开始时间。当前接线保留既有normal→Gather绘制顺序：normal先写已验证的骨骼属性，原Gather presenter随后覆盖其负责的姿态；没有另造Gather时钟或在浏览器执行任务回调。投影失败时暂停本地normal，保留权威姿态，等待新的成功切面。退出演员调用 `dispose()`，不会清世界共享资源或服务端RNG。

原blend推进依据 `3312c4..33138c`，完整caller在 `330dd8` 将S9设1，在 `330df4/330df8` 加载原cap和epsilon。仅实际remaining≥1且weight vector至少2项时，执行整数remaining减法及夹0，再按F32(rem/duration)取原cap F32(.99)，当前权重为F32(1-old)。previous即使权重0也保留；有效vector只有1项时采样只使用当前项。

已覆盖的原finish保持 `32b210`/`32b24c` 语义，按同queue/channel的实际raw count、selected request flags更新本地queue byte效果。原完成/needSelect位出现后，网页保留刚算出的切面并等待下一真实operation，不自行选下一动作。所有marker、RNG及gameplay效果继续只在服务器完整operation中执行。

模块严格消费publisher的bindings与capabilities：未知finish、错queue/channel、非空marker/notify、非零full-return carry、未覆盖range等返回 `projected=false`，调用方继续权威姿势；它不是永久world失败。当前HumanF实际四例可投影，ElfF实际marker尚未覆盖而保留权威姿势。

共享数学安装来源在 `analysis/raw/normal-clock-browser-integration-20261129-v1/shared-core-provenance.json`。scalar clock、完成效果、property/layer与cached数学逐字复用已验来源；非空finish包装仅调整导入路径。浏览器模块声明和资源发布由父任务的唯一content目录生成，本模块不维护另一套身体/文件白名单。

本地 `node --test deploy/source_normal_clock_tests.mjs` 16项通过：原blend、非空finish、rAF小数、重复包、寿命换代、gather暂停、marker回退，以及真实publisher DTO和完整属性对照。该验证不代替kevin/test12的实际浏览器游玩与画面/帧率检查。

已接入的宿主分工：Python在同一次原normal操作完整返回后只读发布切面；两个原格式使用独立入口包装，原189个执行文件保持字节一致。Node在共用输入桥上绑定实际RPC结果与当前角色；唯一声明同时驱动197个Python文件、42项根目录支持、9个原动作bank及浏览器模块。浏览器的世界资源lease复用bank、材质和几何；演员lease单独持有显示时钟并在连接换代时释放。

连接恢复属于自建网页框架：现有永久凭据仍由角色store认证，当前socket另持只在tab RAM中的会话证明。HTTP任务请求读完body后核真实当前socket代次，再进入原任务执行层。连接准备使用45秒单次超时，未收到新welcome的已发起交接另有35秒有界等待。移动input随实际state发送、每次最多一条且不积攒额度；jump按下/松开事件继续单独发送。它们不提供原Native资格，也不重放游戏回调或任务奖励。
