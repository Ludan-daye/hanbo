const storage = new Map<string, unknown>();

type RequestResult = { statusCode: number; data: unknown };
type RequestHandler = (options: {
  url: string;
  method?: string;
  data?: unknown;
  header?: Record<string, string>;
}) => Promise<RequestResult>;

let requestHandler: RequestHandler = async () => ({
  statusCode: 200,
  data: {},
});

export const __setRequestHandler = (handler: RequestHandler): void => {
  requestHandler = handler;
};

// wx.cloud as the mini program sees it on WeChat cloud hosting. Tests install only what they exercise;
// leaving it empty stands for a WeChat too old to have callContainer.
type CloudMock = Record<string, (options: never) => unknown>;
let cloud: CloudMock = {};

export const __setCloud = (next: CloudMock): void => {
  cloud = next;
  Taro.cloud = next;
};

const Taro = {
  cloud,
  reLaunch: async (_options: { url: string }): Promise<void> => {},
  request: (options: {
    url: string;
    method?: string;
    data?: unknown;
    header?: Record<string, string>;
  }) => requestHandler(options),
  getStorageSync: (key: string): unknown => storage.get(key) ?? "",
  setStorageSync: (key: string, value: unknown): void => {
    storage.set(key, value);
  },
  removeStorageSync: (key: string): void => {
    storage.delete(key);
  },
};

export default Taro;
