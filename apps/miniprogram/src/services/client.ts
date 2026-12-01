import { FRONTEND_DEMO } from "../config/env";
import { createApiClient } from "./apiClient";
import { createDemoClient } from "./demo/client";
import { transport } from "./transport";

export const apiClient = FRONTEND_DEMO ? createDemoClient() : createApiClient(transport);
