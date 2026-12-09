import { startStubModel } from "./server.ts";

const port = Number(process.env.STUB_MODEL_PORT ?? 8080);
const stub = await startStubModel({ port });
console.log(`stub-model listening on ${stub.url()}`);
