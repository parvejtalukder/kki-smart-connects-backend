import { ObjectId } from "mongodb";

import { isCloudinaryConfigured } from "../config/cloudinary.js";
import { getDB } from "../config/mongodb.js";
import { destroyImage, detectImageType, uploadImage } from "../services/media.storage.js";

const MEDIA_FOLDER = "kki/media";
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_SEARCH_LENGTH = 100;
const MAX_FORMAT_LENGTH = 10;
const ALLOWED_FORMATS = new Set(["jpeg", "jpg", "png", "webp"]);
const METADATA_LIMITS = { alt: 300, title: 150, caption: 500 };
const METADATA_LABELS = {
  alt: "Alternative text",
  title: "Title",
  caption: "Caption",
};
const MEDIA_FIELDS = ["alt", "title", "caption"];
const REFERENCE_FIELDS = [
  "featuredMediaId",
  "featuredImageId",
  "featuredImage",
  "imageId",
];

const collections = () => {
  const db = getDB();

  return {
    media: db.collection("media"),
    posts: db.collection("posts"),
  };
};

const isValidId = (value) => ObjectId.isValid(value);

const sendInvalidId = (res) =>
  res.status(400).json({
    success: false,
    message: "Invalid media ID.",
  });

const sendNotFound = (res) =>
  res.status(404).json({
    success: false,
    message: "Media not found.",
  });

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildSearchPattern = (value) => {
  const search = typeof value === "string" ? value.trim() : "";

  if (!search) {
    return { pattern: null };
  }

  if (search.length > MAX_SEARCH_LENGTH) {
    return {
      pattern: null,
      error: `Search text must be ${MAX_SEARCH_LENGTH} characters or fewer.`,
    };
  }

  return { pattern: new RegExp(escapeRegex(search), "i") };
};

const parsePagination = (query) => {
  const page = Number.parseInt(query.page, 10);
  const limit = Number.parseInt(query.limit, 10);

  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isInteger(limit) && limit > 0
      ? Math.min(limit, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
};

const buildPagination = (page, limit, total) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

const readMetadataValue = (key, value) => {
  if (typeof value !== "string") {
    return { error: `${METADATA_LABELS[key]} must be text.` };
  }

  const trimmed = value.trim();

  if (trimmed.length > METADATA_LIMITS[key]) {
    return {
      error: `${METADATA_LABELS[key]} must be ${METADATA_LIMITS[key]} characters or fewer.`,
    };
  }

  return { value: trimmed };
};

const readUploadMetadata = (body) => {
  const metadata = { alt: "", title: "", caption: "" };

  for (const key of MEDIA_FIELDS) {
    if (body[key] === undefined) continue;

    const result = readMetadataValue(key, body[key]);

    if (result.error) {
      return { error: result.error };
    }

    metadata[key] = result.value;
  }

  return { metadata };
};

const readMetadataPatch = (body) => {
  const keys = Object.keys(body ?? {});

  if (!keys.length) {
    return { error: "Provide at least one metadata field to update." };
  }

  const unsupported = keys.find((key) => !MEDIA_FIELDS.includes(key));

  if (unsupported) {
    return { error: "Only alt, title and caption can be updated." };
  }

  const updates = {};

  for (const key of keys) {
    const result = readMetadataValue(key, body[key]);

    if (result.error) {
      return { error: result.error };
    }

    updates[key] = result.value;
  }

  return { updates };
};

const publicMediaProjection = {
  _id: 1,
  url: 1,
  format: 1,
  bytes: 1,
  width: 1,
  height: 1,
  alt: 1,
  title: 1,
  caption: 1,
  uploaderType: 1,
  createdAt: 1,
  updatedAt: 1,
};

const toPublicMedia = (document) => ({
  _id: document._id,
  url: document.url,
  format: document.format,
  bytes: document.bytes,
  width: document.width,
  height: document.height,
  alt: document.alt ?? "",
  title: document.title ?? "",
  caption: document.caption ?? "",
  uploaderType: document.uploaderType,
  createdAt: document.createdAt,
  updatedAt: document.updatedAt,
});

const buildReferenceFilter = (media) => {
  const conditions = [];
  const idString = String(media._id);

  REFERENCE_FIELDS.forEach((field) => {
    conditions.push({ [field]: media._id });
    conditions.push({ [field]: idString });
  });

  if (media.url) {
    conditions.push({ "featuredImage.url": media.url });
    conditions.push({ "featuredMedia.url": media.url });
  }

  conditions.push({ "featuredMedia.id": idString });

  return { $or: conditions };
};

const countReferences = async (media) => {
  const filter = buildReferenceFilter(media);
  const posts = collections().posts;

  const [total, published, drafts] = await Promise.all([
    posts.countDocuments(filter),
    posts.countDocuments({ ...filter, status: "published" }),
    posts.countDocuments({ ...filter, status: { $ne: "published" } }),
  ]);

  return { total, published, drafts };
};

export const uploadMedia = async (req, res, next) => {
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

    const metadata = readUploadMetadata(req.body || {});

    if (metadata.error) {
      return res.status(400).json({
        success: false,
        message: metadata.error,
      });
    }

    if (!isCloudinaryConfigured) {
      return res.status(500).json({
        success: false,
        message: "Image storage is not configured.",
      });
    }

    let upload;

    try {
      upload = await uploadImage(req.file.buffer, MEDIA_FOLDER);
    } catch (error) {
      console.error("Media upload failed:", error.message);

      return res.status(502).json({
        success: false,
        message: "Image upload failed. Please try again.",
      });
    }

    const publicId =
      typeof upload?.public_id === "string" ? upload.public_id : "";
    const url = typeof upload?.secure_url === "string" ? upload.secure_url : "";

    if (!publicId || !url) {
      console.error("Media upload returned an incomplete asset.");

      return res.status(502).json({
        success: false,
        message: "Image upload failed. Please try again.",
      });
    }

    const now = new Date();
    const document = {
      publicId,
      url,
      format: typeof upload.format === "string" ? upload.format : "",
      bytes: Number.isFinite(upload.bytes) ? upload.bytes : req.file.size ?? 0,
      width: Number.isFinite(upload.width) ? upload.width : null,
      height: Number.isFinite(upload.height) ? upload.height : null,
      folder: typeof upload.folder === "string" ? upload.folder : MEDIA_FOLDER,
      alt: metadata.metadata.alt,
      title: metadata.metadata.title,
      caption: metadata.metadata.caption,
      uploadedBy: req.dbUser._id,
      uploaderType: req.mediaRole === "admin" ? "admin" : "author",
      authorId: req.mediaRole === "author" ? req.author._id : null,
      origin: "media-library",
      status: "active",
      createdAt: now,
      updatedAt: now,
    };

    let result;

    try {
      result = await collections().media.insertOne(document);
    } catch (error) {
      console.error("Media persistence failed:", error.message);

      try {
        await destroyImage(publicId);
      } catch (cleanupError) {
        console.error("Media cleanup failed:", cleanupError.message);
      }

      return res.status(500).json({
        success: false,
        message: "Media could not be saved. Please try again.",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Media uploaded successfully.",
      media: toPublicMedia({ ...document, _id: result.insertedId }),
    });
  } catch (error) {
    return next(error);
  }
};

export const getMedia = async (req, res, next) => {
  try {
    const { pattern, error } = buildSearchPattern(req.query.q);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    let format = "";

    if (req.query.format !== undefined && req.query.format !== "") {
      format = String(req.query.format).trim().toLowerCase();

      if (format.length > MAX_FORMAT_LENGTH || !ALLOWED_FORMATS.has(format)) {
        return res.status(400).json({
          success: false,
          message: "Choose a valid image format.",
        });
      }
    }

    const { page, limit, skip } = parsePagination(req.query);
    const filter = { status: "active" };

    if (format) {
      filter.format = format;
    }

    if (pattern) {
      filter.$or = [{ title: pattern }, { caption: pattern }, { alt: pattern }];
    }

    const media = collections().media;

    const [items, total] = await Promise.all([
      media
        .find(filter, { projection: publicMediaProjection })
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      media.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Media retrieved successfully.",
      media: items.map(toPublicMedia),
      pagination: buildPagination(page, limit, total),
    });
  } catch (error) {
    return next(error);
  }
};

export const getMediaItem = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return sendInvalidId(res);
    }

    const item = await collections().media.findOne(
      { _id: new ObjectId(id), status: "active" },
      { projection: publicMediaProjection }
    );

    if (!item) {
      return sendNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Media retrieved successfully.",
      media: toPublicMedia(item),
    });
  } catch (error) {
    return next(error);
  }
};


export const updateMediaItem = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return sendInvalidId(res);
    }

    const patch = readMetadataPatch(req.body || {});

    if (patch.error) {
      return res.status(400).json({ success: false, message: patch.error });
    }

    const updated = await collections().media.findOneAndUpdate(
      { _id: new ObjectId(id), status: "active" },
      { $set: { ...patch.updates, updatedAt: new Date() } },
      {
        returnDocument: "after",
        projection: publicMediaProjection,
      }
    );

    if (!updated) {
      return sendNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Media metadata updated successfully.",
      media: toPublicMedia(updated),
    });
  } catch (error) {
    return next(error);
  }
};

export const deleteMediaItem = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return sendInvalidId(res);
    }

    const media = collections().media;
    const existing = await media.findOne({
      _id: new ObjectId(id),
      status: "active",
    });

    if (!existing) {
      return sendNotFound(res);
    }

    const references = await countReferences(existing);

    if (references.published > 0) {
      return res.status(409).json({
        success: false,
        message:
          "This image is used by published publications and cannot be deleted.",
      });
    }

    if (references.total > 0) {
      return res.status(409).json({
        success: false,
        message:
          "This image is used by unpublished publications and cannot be deleted.",
      });
    }

    const claimed = await media.findOneAndUpdate(
      { _id: existing._id, status: "active" },
      { $set: { status: "deleting", updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    if (!claimed) {
      return res.status(409).json({
        success: false,
        message:
          "This media item is already being deleted. Reload and try again.",
      });
    }

    const rechecked = await countReferences(claimed);

    if (rechecked.total > 0) {
      await media.updateOne(
        { _id: claimed._id, status: "deleting" },
        { $set: { status: "active", updatedAt: new Date() } }
      );

      return res.status(409).json({
        success: false,
        message:
          "This image is now used by a publication and cannot be deleted.",
      });
    }

    try {
      await destroyImage(claimed.publicId);
    } catch (error) {
      console.error("Media asset deletion failed:", error.message);

      await media.updateOne(
        { _id: claimed._id, status: "deleting" },
        { $set: { status: "active", updatedAt: new Date() } }
      );

      return res.status(502).json({
        success: false,
        message: "The stored image could not be deleted. Please try again.",
      });
    }

    const now = new Date();

    await media.updateOne(
      { _id: claimed._id, status: "deleting" },
      { $set: { status: "deleted", deletedAt: now, updatedAt: now } }
    );

    return res.status(200).json({
      success: true,
      message: "Media deleted successfully.",
    });
  } catch (error) {
    return next(error);
  }
};

