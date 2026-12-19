import { isCloudinaryConfigured } from "../config/cloudinary.js";
import { detectImageType, uploadImage } from "../services/media.storage.js";

const PROFILE_FOLDER = "kki/profiles";

export const uploadProfilePhoto = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Image file is required.",
      });
    }

    if (!detectImageType(req.file.buffer)) {
      return res.status(400).json({
        success: false,
        message: "File is not a valid JPEG, PNG, or WebP image.",
      });
    }

    if (!isCloudinaryConfigured) {
      return res.status(500).json({
        success: false,
        message: "Image storage is not configured.",
      });
    }

    const upload = await uploadImage(req.file.buffer, PROFILE_FOLDER);

    return res.status(200).json({
      success: true,
      message: "Profile photo uploaded successfully.",
      data: { url: upload.secure_url },
    });
  } catch (error) {
    console.error("Profile photo upload failed:", error);

    return res.status(502).json({
      success: false,
      message: "Image upload failed. Please try again.",
    });
  }
};
