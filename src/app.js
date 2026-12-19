import express from "express";
import cors from "cors";

import translateRoutes from "./routes/translate.routes.js";
import usersRoutes from "./routes/users.routes.js";
import messagesRouter from "./routes/messages.routes.js";
import uploadsRoutes from "./routes/uploads.routes.js";
import authorRoutes from "./routes/authors.routes.js"
import adminRoutes from "./routes/admin.routes.js";
import authorStudioRoutes from "./routes/author.routes.js";
import publicPostsRoutes from "./routes/publicPosts.routes.js";
import articlesRoutes from "./routes/articles.routes.js";
import mediaRoutes from "./routes/media.routes.js";

const app = express();

app.use(cors({
  origin: process.env.CLIENT_URL || "http://localhost:3000",
}));

app.use(express.json({ limit: "1000kb" }));

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "KKI Smart Connects API is running.",
  });
});

app.use("/api/users", usersRoutes);
app.use("/api/authors", authorRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/author", authorStudioRoutes);
app.use("/api/posts", publicPostsRoutes);
app.use("/api/articles", articlesRoutes);
app.use("/api/media", mediaRoutes);
app.use("/api/uploads", uploadsRoutes);
app.use("/api/messages", messagesRouter);
app.use("/api/translate", translateRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
  });
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({
    success: false,
    message: "Internal server error.",
  });
});

export default app;