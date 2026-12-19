import { Router } from "express";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import requireVerifiedAuthor from "../middleware/requireVerifiedAuthor.js";
import {
  getApplication,
  getApplicationStatus,
  getPost,
  getStudio,
} from "../controllers/author.controller.js";

const router = Router();

router.get("/application-status", verifyFirebaseToken, getApplicationStatus);

router.use(verifyFirebaseToken, requireVerifiedAuthor);

router.get("/studio", getStudio);
router.get("/applications/:id", getApplication);
router.get("/posts/:id", getPost);

export default router;
