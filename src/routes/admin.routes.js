import { Router } from "express";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import requireAdmin from "../middleware/requireAdmin.js";
import {
  getApplication,
  getApplications,
  getAuthors,
  getPosts,
  updateApplicationStatus,
  updateAuthorVerification,
  updatePostStatus,
} from "../controllers/admin.controller.js";

const router = Router();

router.use(verifyFirebaseToken, requireAdmin);

router.get("/applications", getApplications);
router.get("/applications/:id", getApplication);
router.patch("/applications/:id/status", updateApplicationStatus);

router.get("/authors", getAuthors);
router.patch("/authors/:id/verify", updateAuthorVerification);

router.get("/posts", getPosts);
router.patch("/posts/:id/status", updatePostStatus);

export default router;
