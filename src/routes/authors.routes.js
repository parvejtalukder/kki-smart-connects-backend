import { Router } from "express";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import { initialSubmit } from "../controllers/authors.controller.js";

const router = Router();
router.post("/application", verifyFirebaseToken, initialSubmit);

export default router;