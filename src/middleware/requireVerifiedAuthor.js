import { getDB } from "../config/mongodb.js";

const requireVerifiedAuthor = async (req, res, next) => {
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
      return res.status(404).json({
        success: false,
        message: "Account not found.",
      });
    }

    const author = await db.collection("authors").findOne({ userId: user._id });

    if (!author) {
      return res.status(404).json({
        success: false,
        message: "Author record not found.",
      });
    }

    if (author.verified !== true) {
      return res.status(403).json({
        success: false,
        message: "Author verification required.",
      });
    }

    req.dbUser = user;
    req.author = author;

    return next();
  } catch (error) {
    return next(error);
  }
};

export default requireVerifiedAuthor;
