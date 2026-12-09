import { createExampleMcpServer } from "./server.ts";

const port = Number(process.env.PORT ?? 8090);
createExampleMcpServer().listen(port, () => {
  console.log(`example-mcp listening on http://127.0.0.1:${port}/mcp`);
});
