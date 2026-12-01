# M20 Vue 巡检工作台

面向船厂巡检的 Vue 演示工作台，包含可收起的功能栏、二维栅格、三维点云、模拟相机、设备遥测，以及导航、建图、遥控和模拟急停。

工作台的分栏和部分入口参考了 QuadPatrol 界面。地图、点云与相机画面在项目内生成。[参考项目](https://github.com/KunKunXiang/QuadPatrol)

## 启动

使用 Node.js 22.12 或更新版本。

```sh
npm ci
npm run dev
```

打开 [巡检工作台](http://127.0.0.1:5178/inspection)。选择一张演示地图并连接模拟设备，即可体验位姿设定、巡检、建图和遥控。保存的演示地图存放在当前浏览器。

## 本地归档地图

「巡检控制 → 选择地图」中的「已有地图」读取本机的 `local-maps/catalog.json`。选中地图后，可切换二维栅格和三维点云。归档地图用于预览，模拟导航和建图可在「演示地图」中体验。

栅格保留原始 PGM 灰度像素，点云使用已处理的小端 Float32 XYZ 文件。Vite 开发和本地预览会读取 `local-maps/`。

位姿演示从本机的 `public/pose-demo/` 读取地图资源。两个数据目录均由 Git 忽略。直接从仓库克隆可运行工作台和内置模拟地图。查看实采地图或位姿演示前，需要在对应目录放入本地数据。在已有 `public/pose-demo/` 数据的工作区构建时，Vite 会把该目录复制到本机 `dist/pose-demo/`。

## 构建

```sh
npm run build
npm run preview
```

构建产物位于 `dist/`。应用入口位于 `src/workbench/main.js`。
