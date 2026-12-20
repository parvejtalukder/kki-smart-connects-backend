import { adminAuth } from "../config/firebaseAdmin.js";
import { getDB } from "../config/mongodb.js";

const verifyFirebaseToken = async (req, res, next) => {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
  }

  let decodedToken;

  try {
    const token = authorization.slice(7);
    decodedToken = await adminAuth.verifyIdToken(token);
  } catch (error) {
    console.error(
      "Firebase token verification failed:",
      error.code || error.message
    );
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token.",
    });
  }

  try {
    const user = await getDB()
      .collection("users")
      .findOne(
        { firebaseUid: decodedToken.uid },
        { projection: { status: 1 } }
      );

    if (user?.status === "blocked") {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_BLOCKED",
        message: "Your account has been blocked. Please contact the editorial team.",
      });
    }

    req.user = decodedToken;
    return next();
  } catch (error) {
    return next(error);
  }
};

export default verifyFirebaseToken;
