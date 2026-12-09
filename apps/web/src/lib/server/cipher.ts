import { cipherFromEnv } from "@agent-base/core";

// 进程启动时即校验 MASTER_KEY：缺失或不合法直接抛错，拒绝启动
export const cipher = cipherFromEnv();
