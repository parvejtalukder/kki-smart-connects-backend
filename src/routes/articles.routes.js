import { Router } from "express";

import { getPublicArticle } from "../controllers/articles.controller.js";

const router = Router();

router.get("/:slug", getPublicArticle);

export default router;
