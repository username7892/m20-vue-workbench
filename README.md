# M20 Vue 巡检工作台

面向船厂巡检的 Vue 工作台，包含统一的实时工作台、本地模拟巡检与归档地图预览。

工作台的分栏和部分入口参考了 QuadPatrol 界面。地图、点云与相机画面在项目内生成。[参考项目](https://github.com/KunKunXiang/QuadPatrol)

## 在另一台电脑开发

安装 Node.js 22.12 或更新版本。本次验证使用 Node.js 22.23.4，有 nvm 时可在仓库根目录执行 `nvm install` 和 `nvm use`。

第一次下载使用有仓库权限的 GitHub 账号。

```sh
git clone https://github.com/username7892/m20-vue-workbench.git
cd m20-vue-workbench
```

已有仓库时，先保存本地改动，在仓库内执行以下命令。`git fetch` 只更新远端引用，`merge --ff-only` 将当前 main 快进到已下载的版本。若本地有独立提交，快进会停止并保留这些提交。

```sh
git fetch origin
git switch main
git merge --ff-only origin/main
```

首次开发可从更新后的 main 建立自己的分支，然后安装锁定的依赖并启动仿真。

```sh
git switch -c dev/inspection-ui
npm ci
npm run sim
```

安装依赖后即可离线使用。修改 Vue 文件时页面自动更新。运行 `npm test` 检查接口与仿真数据，运行 `npm run build` 验证正式构建。

| 页面 | 可验证内容 |
| --- | --- |
| [实时工作台预览](http://127.0.0.1:5179/inspection) | 合成车间的 2D 栅格、3D 点云、模拟电量和每秒 10 次的位姿更新。保留实机界面的原有标签，页面左下角标明本地仿真。 |
| [仿真测试](http://127.0.0.1:5179/inspection?view=simulation) | 连接模拟设备，选择「总装车间」等演示地图，点击「地图点选」，在图中按下并拖动设置朝向。点击「确认位姿」，选「车间外围巡检」，再点「切换地图并开始导航」。 |
| [仿真路线编辑](http://127.0.0.1:5179/inspection?view=simulation-tasks) | 在浏览器内编辑模拟巡检路线。保存的数据属于当前浏览器和端口。 |
| [位姿回放](http://127.0.0.1:5179/pose-demo.html) | 播放合成点云场景、轨迹和模拟人员事件。「演示车间 · 位姿回放」用于回放，交互式巡检请切到「演示地图」。 |

`npm run sim` 使用独立的 Vite 配置，只监听 `127.0.0.1:5179`。它不加载现场环境文件，不启动 SSH、ROS、设备代理和录像服务。模拟接口只读，写请求返回 405，未模拟的接口返回 404。真实视频、RFID 硬件、人员库和实机任务执行需要现场服务。仓库不包含实采地图、私钥、账号、录包或录像。

合成场景复用 `src/workbench/map/generateScene.js`，仿真接口在 `scripts/simulation.js`。正式的开发与生产入口保持独立。2026-12-12 核对的 GOS 镜像为 `m20-vue-workbench:8ee2617-lan-video`，对应提交 `2ed3898`。用 `git diff 2ed3898..HEAD` 查看此后的修改。

## 实机联调与普通开发

```sh
npm ci
npm run dev
```

打开 [巡检工作台](http://127.0.0.1:5178/)，也可使用原来的 [/inspection 入口](http://127.0.0.1:5178/inspection)。首页为实机工作台。本机单独配置实机服务后方可联调。

仅体验交互式模拟时，建议使用上面的 `npm run sim`。从左栏进入「仿真测试」，选择一张演示地图并连接模拟设备，即可体验位姿设定、巡检、建图和遥控。保存的演示地图存放在当前浏览器。

## M20 实机功能

左栏「作业控制」保留「巡检总览」和「实时工作台」。访问旧书签 `/?view=m20` 会在当前历史记录中切换到实时工作台。导航、建图和设备姿态在同一右栏切换。任务表单、路线编辑和周期计划从「巡检任务」进入。打开页面不会自动执行任务。详见[巡检平台功能说明](巡检平台功能说明.md)。

在 `.env.local` 中将 `M20_BACKEND_URL` 设置为 M20 Spring Boot 服务地址，再启动本平台。使用独立检测预览服务时，可设置 `M20_DETECTION_URL`。未配置后端时，实机栏目会显示连接不可用。本地模拟、归档地图和位姿演示可独立使用。

```dotenv
M20_BACKEND_URL=http://127.0.0.1:8080
```

### 部署能力与验证

开发服务器在启动时读取 Vite 变量，生产前端在构建时读取。生产部署仍需另外为代理配置服务地址。下列字段均为公开的前端元数据，勿填令牌或口令。

| 变量 | 含义 |
| --- | --- |
| `VITE_M20_BACKEND_ID` | 核对过的目标后端构建或部署标识 |
| `VITE_M20_DEVICE_ID` | 对应设备标识，用于识别未决任务 |
| `VITE_M20_BACKEND_VERSION` | 本次核对的后端版本，建议在快照版本后加运行包摘要前缀 |
| `VITE_M20_DEVICE_VERSION` | 本次核对的设备软件版本 |
| `VITE_M20_VERIFIED` | 经隔离验收且与该部署匹配的能力名，以逗号分隔。默认留空 |

「机器狗管理 → 版本与能力」显示构建声明，缺失的版本标为待核实。标识和版本仅使用公开的字母、数字、下划线、点、加号与连字符，首字符为字母、数字或下划线，最长 48 位。版本字段只用于记录和核对，不能开启能力。未决启动记录保存当时的标识与版本，发现变化后只能只读核对，不能在新部署解除旧等待。

两个标识和对应能力名同时具备才开放相应入口。变更部署目标后重新核验并构建。前端声明不授予操作权限，设备控制开关、并发互斥和地图版本检查仍需服务端实际执行。

- `posture` 用于起立和趴下，须验证与任务、建图及充电的服务端互斥。
- `charge` 用于充电任务与末点回充，须验证 `CHARGE`、桩位读取及地图、路线、桩位版本冲突拒绝。充电表单目前仅支持已确认的 `CHARGING_OFFSET`。未验证时不改发巡检。
- `schedule` 用于周期计划写入和启停。即使未开放写入，运动操作也需要有效的周期状态。缺失、过期或冲突时按提示核对，不能推断为已停用。
- 原站链接按最终内容分别核验。地图内部工具对应 `diagnostics`，高级任务日志对应 `taskLogs`，设备诊断对应 `integration`，回放对应 `playback`，证据归档对应 `evidence`。仅返回重定向或跳到控制台首页不算通过。

本版没有开放实机连续运动和任务重发。启动结果未知时只读核对并保留原键。切换前端版本前先核对活动任务和未决记录，勿清除会话存储。不要把软件停止响应当作设备已停的证明。

### 时钟与状态有效期

工作台、任务控制和设备管理共同核对服务时间 `health.time`、机器人观测时间 `robot.observedAt` 和每次响应的页面接收时间。来源时间必须含时区，晚于该次接收、缺失、不合法或到达 15 秒有效期均不能用于启动。服务同时提供 `epochMillis` 时，两种表示须一致到毫秒。重复响应不会延长来源读数的有效期。页面每秒更新显示，提交及继续前重新按当前时间校验。软件停止独立于本检查。

「机器狗管理」显示北京时间及接收时间与来源时间的差值，其中包含传输延迟。排查异常时先记录检查机、GOS、NOS 和接口时间及同步状态。只有在获准的停机窗口、无活动任务、周期计划停用且无建图和录制时才校时。校时后核对持续回读、定位、导航、计划和授时源，重启后复核。历史记录保持原值，列表标出创建、结束及统计生成时间的先后矛盾。

### 地图修订与位姿复测

地图目录 `/api/workbench/maps` 的 `revisions[地图键]`、位姿和激光点云采用相同的文件修订标识。它按顺序记录栅格、配置、点云的修改时间、大小、状态变更时间和 inode。元数据变化也可能使绑定失效，文件修订不能证明现场地图准确。

工作台代理在保存路线绑定时核对 `routeId`、`routeVersion`、`mapKey`、`mapRevision`。缺少修订或与目录不符时返回 409。原有记录保留，逐点确认原图后，在「巡检任务」选择「核对并补绑」并刷新核对。启动、继续和计划启用时页面重新读取目录及绑定。请同步更新代理和前端，旧页面应重新加载。这里的检查不覆盖直接调用 GOS 或后台已启用计划的后续轮次。

在「M20 实机位姿」展开「位姿复测」，现场确认静止和时钟后点击「重新计时」。同一地图、修订和 map 参考系下保留最近 30 秒的接收帧，按轴展示最大值减最小值。导出的 JSON 包含接收时间、样本和统计值。切图、无效帧、断流或接收时间倒退会清空窗口，复测结束时请及时导出。定位精度须根据独立现场证据和项目阈值判定。

### 人员与读卡权限

人员档案按 `/api/personnel-auth/me` 确认的有效账号开放。管理员和登记员可编辑，查看者只读。公共状态栏与机器狗管理只显示匿名读卡摘要。

RFID 管理单独核实明细读取权限。当前前端识别同一接口返回的可选布尔值 `canReadRfidDetails`，只有明确为 `true` 才显示标签明细。前往绑定还要求 `canBindRfid` 为 `true`，并且账号可编辑、标签符合绑定条件。部署时需核对实际字段和服务端的访问控制。接口仅提供角色或读卡数据时，前端保持匿名。

### 测试

`npm run test:workbench` 执行工作台隔离测试，覆盖 Vue 页面、导航、控制会话、延迟预检查、切图、路线绑定及未决恢复。测试将设备请求替换为内存响应，不需要设备或监听端口。`npm test` 还包括需要本机回环监听的代理、话题及视频录制测试。再运行 `npm run build` 和 `git diff --check`。浏览器布局、WebGL、真实媒体和部署互斥须另行验证。

## 本地归档地图

「巡检控制 → 选择地图」中的「已有地图」读取本机的 `local-maps/catalog.json`。选中地图后，可切换二维栅格和三维点云。归档地图用于预览，模拟导航和建图可在「演示地图」中体验。

栅格保留原始 PGM 灰度像素，点云使用已处理的小端 Float32 XYZ 文件。Vite 开发和本地预览会读取 `local-maps/`。

位姿演示从本机的 `public/pose-demo/` 读取地图资源。两个数据目录均由 Git 忽略。直接从仓库克隆可运行工作台和内置模拟地图。查看实采地图或位姿演示前，需要在对应目录放入本地数据。在已有 `public/pose-demo/` 数据的工作区构建时，Vite 会把该目录复制到本机 `dist/pose-demo/`。

## 构建

```sh
npm run build
npm start
```

构建产物位于 `dist/`，应用入口位于 `src/workbench/main.js`。`npm run preview` 也可在本机预览构建。开发、预览与 `npm start` 默认监听 `127.0.0.1:5178`。使用 `npm test` 验证 M20 请求转发、会话、录像流和旧页面跳转。

## GOS Docker 部署

在能访问 npm 的开发机上，从已提交的版本准备发布包。

```sh
bash scripts/prepare-docker-release.sh HEAD /tmp/m20-workbench-release.tar.gz
```

把发布包解压到 GOS 的发布目录。工作台通过主机网络访问 GOS 上已有的 Spring Boot 和媒体服务，部署使用端口 `5178`。无外网的 GOS 可以提前从联网电脑传入与 GOS 架构匹配的 `node:22-bookworm` 和 `mwader/static-ffmpeg:8.0.1` 镜像，再使用 `docker load` 导入。FFmpeg 用于相机快照。

为 Compose 配置下列环境变量。SSH 密钥和 `known_hosts` 使用 GOS 已有文件，只读挂载。

```dotenv
M20_LISTEN_HOST=172.20.21.2
M20_WORKBENCH_PORT=5178
M20_ODOM_SSH_HOST=user@10.21.31.106
M20_NOS_SSH_KEY=/home/user/.ssh/id_ed25519
M20_NOS_KNOWN_HOSTS=/home/user/.ssh/known_hosts
M20_DATA_DIRECTORY=/home/user/dh_code/m20-workbench-deploy/data
M20_RUN_UID=1003
M20_RUN_GID=1003
```

UID 和 GID 使用 GOS 上运行服务的账号。数据根目录需要包含 `route-maps/`、`local-maps/` 和 `pose-demo/`。首次迁移时，把本机 `.m20-route-maps/`、`local-maps/` 和 `public/pose-demo/` 的内容分别复制到这三个目录。`route-maps/` 对运行账号开放写入，用于保存路线和 106 地图的绑定。这些数据目录独立于每次发布。

巡检话题录制默认使用数据根目录下的 `topic-recordings/`。如果 GOS 有独立数据分区，可通过 `M20_RECORDINGS_DIRECTORY` 指定该分区上的目录。部署前创建目录并给运行账号写权限。下载包解压后，`bag/` 内包含 ROS 2 SQLite3 数据库和 `metadata.yaml`。回放 RTK 话题时加载设备使用的 `fibocom_msgs` 消息包。

接入微光相机时，在 GOS 的 MediaMTX 中配置 `camera-lowlight` 路径，并在 `gos.env` 中设置 `M20_LOWLIGHT_WEBRTC_ORIGIN=http://172.20.21.2:8889`。GOS 地址变化时把此变量也更新为浏览器能访问的新地址。

启用视频录制时，在 `gos.env` 中设置 `M20_VIDEO_RECORDING_RTSP_ORIGIN=rtsp://127.0.0.1:8555`。工作台从同一台 GOS 上的 MediaMTX 拉取选中的相机。可选路径为 `camera-front`、`camera-lowlight` 和 `camera-rear`，默认录制前摄和微光相机。录像保存在话题录制数据盘的 `videos/` 子目录，结束后可下载包含各路 MP4 的压缩包。

在发布目录运行 `docker compose --env-file /path/to/gos.env up -d --build`。打开 [GOS 巡检工作台](http://172.20.21.2:5178/inspection)。实机建图还使用 GOS 网关的命名建图命令和 106 上既有的命名建图授权。

### GOS 更换 IP 后更新工作台

在 GOS 的终端查看新的 IPv4 地址。可以使用 GOS 的本地终端，也可以通过新地址 SSH 登录。

```bash
ip -4 -br addr
```

选择操作电脑能访问的网卡地址。把下面的示例地址 `192.168.1.50` 换成实际的新 IP。工作台会使用该地址所在的网段检查客户端访问。

```bash
GOS_NEW_IP=192.168.1.50
WORKBENCH_DIR="$HOME/dh_code/m20-workbench-deploy"

sed -i "s/^M20_LISTEN_HOST=.*/M20_LISTEN_HOST=$GOS_NEW_IP/" "$WORKBENCH_DIR/gos.env"

cd "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' m20-workbench-workbench-1)"
docker compose -p m20-workbench --env-file "$WORKBENCH_DIR/gos.env" up -d --no-build
```

在操作电脑打开 `http://新IP:5178/inspection`。如果配置了其他端口，使用 `gos.env` 中 `M20_WORKBENCH_PORT` 的值。

相机和检测视频的浏览器访问地址也需要改成 GOS 的新 IP。在同一个 GOS 终端执行。重启巡检后端前，先结束正在运行的巡检。

```bash
VIDEO_ENV="$HOME/dh_code/m20-inspection-demo/deploy/gos/m20-inspection.env"

sed -i \
  -e "s/^M20_VIDEO_HOST=.*/M20_VIDEO_HOST=$GOS_NEW_IP/" \
  -e "s/^M20_DETECTION_WEBRTC_HOST=.*/M20_DETECTION_WEBRTC_HOST=$GOS_NEW_IP/" \
  "$VIDEO_ENV"

sudo systemctl restart m20-inspection
```

只更换操作电脑的 Wi-Fi 时，确认它能访问 GOS 当前的地址即可。工作台的数据目录独立于监听地址和容器发布目录。
