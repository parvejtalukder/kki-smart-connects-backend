import { Router } from "express";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import requireVerifiedAuthor from "../middleware/requireVerifiedAuthor.js";
import {
  getApplication,
  getApplicationStatus,
  getPost,
  getStudio,
} from "../controllers/author.controller.js";
import {
  createAuthorPost,
  deleteAuthorPost,
  updateAuthorPost,
} from "../controllers/authorPosts.controller.js";

const router = Router();

router.get("/application-status", verifyFirebaseToken, getApplicationStatus);

router.use(verifyFirebaseToken, requireVerifiedAuthor);

router.get("/studio", getStudio);
router.get("/applications/:id", getApplication);
router.get("/posts/:id", getPost);
router.post("/posts", createAuthorPost);
router.patch("/posts/:id", updateAuthorPost);
router.delete("/posts/:id", deleteAuthorPost);

export default router;
