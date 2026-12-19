import { Router } from "express";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import requireAdmin from "../middleware/requireAdmin.js";
import requireMediaAccess from "../middleware/requireMediaAccess.js";
import { uploadMediaImage } from "../middleware/upload.js";
import {
  deleteMediaItem,
  getMedia,
  getMediaItem,
  updateMediaItem,
  uploadMedia,
} from "../controllers/media.controller.js";

const router = Router();

router.get("/", verifyFirebaseToken, requireMediaAccess, getMedia);
router.post(
  "/",
  verifyFirebaseToken,
  requireMediaAccess,
  uploadMediaImage,
  uploadMedia
);
router.get("/:id", verifyFirebaseToken, requireMediaAccess, getMediaItem);
router.patch("/:id", verifyFirebaseToken, requireMediaAccess, updateMediaItem);
router.delete("/:id", verifyFirebaseToken, requireAdmin, deleteMediaItem);

export default router;
