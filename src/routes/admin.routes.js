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
import {
  createAdminPost,
  deleteAdminPost,
  getAdminPost,
  updateAdminPost,
} from "../controllers/adminPosts.controller.js";
import {
  getUser,
  getUsers,
  updateUserRole,
  updateUserStatus,
} from "../controllers/adminUsers.controller.js";

const router = Router();

router.use(verifyFirebaseToken, requireAdmin);

router.get("/applications", getApplications);
router.get("/applications/:id", getApplication);
router.patch("/applications/:id/status", updateApplicationStatus);

router.get("/authors", getAuthors);
router.patch("/authors/:id/verify", updateAuthorVerification);

router.get("/posts", getPosts);
router.post("/posts", createAdminPost);
router.get("/posts/:id", getAdminPost);
router.patch("/posts/:id/status", updatePostStatus);
router.patch("/posts/:id", updateAdminPost);
router.delete("/posts/:id", deleteAdminPost);

router.get("/users", getUsers);
router.get("/users/:id", getUser);
router.patch("/users/:id/role", updateUserRole);
router.patch("/users/:id/status", updateUserStatus);

export default router;
