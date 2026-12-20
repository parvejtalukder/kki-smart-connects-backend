import { getDB } from "../config/mongodb.js";

const requireAdmin = async (req, res, next) => {
  try {
    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const user = await getDB()
      .collection("users")
      .findOne(
        { firebaseUid },
        { projection: { displayName: 1, email: 1, role: 1, status: 1 } }
      );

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

    if (user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Administrator access required.",
      });
    }

    req.adminUser = user;

    return next();
  } catch (error) {
    return next(error);
  }
};

export default requireAdmin;
