import { Router } from "express";

import { getPublishedPosts } from "../controllers/publicPosts.controller.js";

const router = Router();

router.get("/", getPublishedPosts);

export default router;
