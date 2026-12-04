import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";

getEnv();

const port = Number(process.env.PORT ?? "3000");

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535");
}

const app = createApp();

app.listen(port, () => {
  console.log(`Backend listening on port ${port}`);
});
