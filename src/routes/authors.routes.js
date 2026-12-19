import { Router } from "express";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import { initialSubmit } from "../controllers/authors.controller.js";
import {
  getPublicAuthor,
  getPublicAuthors,
} from "../controllers/publicAuthors.controller.js";

const router = Router();

router.get("/", getPublicAuthors);
router.get("/:id", getPublicAuthor);

router.post("/application", verifyFirebaseToken, initialSubmit);

export default router;