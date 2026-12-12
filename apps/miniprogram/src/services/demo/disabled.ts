// 非演示 H5 不打包模拟后端。若调用方漏掉模式判断，明确报错而不是返回模拟数据。
const disabled = (): never => {
  throw new Error("FRONTEND_DEMO_DISABLED");
};

export {
  disabled as createDemoClient,
  disabled as demoEnrollFace,
  disabled as demoUploadImage,
  disabled as prepareDemoWorkerPreview,
  disabled as readDemoState,
  disabled as resetDemoState,
};
