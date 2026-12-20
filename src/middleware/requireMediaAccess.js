import { getDB } from "../config/mongodb.js";

const requireMediaAccess = async (req, res, next) => {
  try {
    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const db = getDB();
    const user = await db.collection("users").findOne({ firebaseUid });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Authenticated account was not found.",
      });
    }

    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_BLOCKED",
        message: "Your account has been blocked. Please contact the editorial team.",
      });
    }

    if (user.role === "admin") {
      req.dbUser = user;
      req.author = null;
      req.mediaRole = "admin";

      return next();
    }

    const author = await db.collection("authors").findOne({ userId: user._id });

    if (!author || author.verified !== true) {
      return res.status(403).json({
        success: false,
        message:
          "Media library access requires an administrator or verified author account.",
      });
    }

    req.dbUser = user;
    req.author = author;
    req.mediaRole = "author";

    return next();
  } catch (error) {
    return next(error);
  }
};

export default requireMediaAccess;
