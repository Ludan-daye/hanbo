import { FRONTEND_DEMO } from "../config/env";
import { createApiClient } from "./apiClient";
import { createDemoClient } from "./demo/client";
import { defaultTransport } from "./transport";

export const apiClient = FRONTEND_DEMO ? createDemoClient() : createApiClient(defaultTransport());
