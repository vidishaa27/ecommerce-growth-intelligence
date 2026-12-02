import cors from "cors";
import express from "express";

export function createApp(): express.Express {
  const corsOrigin = process.env.CORS_ORIGIN?.trim() || "http://localhost:5173";
  if (corsOrigin === "*") {
    throw new Error("CORS_ORIGIN must not be '*'");
  }

  const app = express();

  app.use(cors({ origin: [corsOrigin] }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  return app;
}
