import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";
import {
  resolveFeaturedMediaId,
  validatePostPayload,
} from "../services/postPayload.js";

const AUTHOR_POST_STATUSES = new Set(["draft", "pending"]);

const collections = () => {
  const db = getDB();

  return {
    posts: db.collection("posts"),
  };
};

const isValidId = (value) => ObjectId.isValid(value);

const serializePost = (post) => ({
  _id: post._id,
  order: post.order ?? null,
  title: post.title,
  category: post.category,
  theme: post.theme ?? "",
  content: post.content,
  wordCount: post.wordCount ?? 0,
  status: post.status,
  slug: post.slug ?? null,
  featuredMediaId: post.featuredMediaId ?? null,
  createdAt: post.createdAt ?? null,
  updatedAt: post.updatedAt ?? null,
  publishedAt: post.publishedAt ?? null,
});

const readStatus = (body, fallback = "draft") => {
  if (!Object.prototype.hasOwnProperty.call(body ?? {}, "status")) {
    return { status: fallback };
  }

  const status = typeof body.status === "string" ? body.status.trim() : "";

  if (status === "published") {
    return { error: "Authors cannot publish their own submissions." };
  }

  if (!AUTHOR_POST_STATUSES.has(status)) {
    return { error: "Post status must be draft or pending." };
  }

  return { status };
};

export const createAuthorPost = async (req, res, next) => {
  try {
    const body = req.body || {};
    const { data, error } = validatePostPayload(body);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const statusResult = readStatus(body, "draft");

    if (statusResult.error) {
      return res.status(400).json({
        success: false,
        message: statusResult.error,
      });
    }

    const mediaField = await resolveFeaturedMediaId(body);

    if (mediaField.error) {
      return res.status(400).json({
        success: false,
        message: mediaField.error,
      });
    }

    const now = new Date();
    const document = {
      ...data,
      authorId: req.author._id,
      userId: req.dbUser._id,
      order: 1,
      status: statusResult.status,
      createdAt: now,
      updatedAt: now,
    };

    if (mediaField.provided && mediaField.value) {
      document.featuredMediaId = mediaField.value;
    }

    const result = await collections().posts.insertOne(document);

    return res.status(201).json({
      success: true,
      message:
        statusResult.status === "pending"
          ? "Publication submitted for review successfully."
          : "Publication draft saved successfully.",
      post: serializePost({ ...document, _id: result.insertedId }),
    });
  } catch (error) {
    return next(error);
  }
};

export const updateAuthorPost = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    const { posts } = collections();
    const existing = await posts.findOne({
      _id: new ObjectId(id),
      authorId: req.author._id,
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    if (existing.status === "published") {
      return res.status(409).json({
        success: false,
        message: "Published publications can only be edited by an administrator.",
      });
    }

    const body = req.body || {};
    const { data, error } = validatePostPayload(body, { partial: true });

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const statusResult = Object.prototype.hasOwnProperty.call(body, "status")
      ? readStatus(body)
      : { status: undefined };

    if (statusResult.error) {
      return res.status(400).json({
        success: false,
        message: statusResult.error,
      });
    }

    const mediaField = await resolveFeaturedMediaId(body);

    if (mediaField.error) {
      return res.status(400).json({
        success: false,
        message: mediaField.error,
      });
    }

    const updates = { ...data };
    const unset = {};

    if (statusResult.status !== undefined) {
      updates.status = statusResult.status;
    }

    if (mediaField.provided) {
      if (mediaField.value) {
        updates.featuredMediaId = mediaField.value;
      } else {
        unset.featuredMediaId = "";
      }
    }

    if (!Object.keys(updates).length && !Object.keys(unset).length) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one field to update.",
      });
    }

    const update = { $set: { ...updates, updatedAt: new Date() } };

    if (Object.keys(unset).length) {
      update.$unset = unset;
    }

    const updated = await posts.findOneAndUpdate(
      {
        _id: existing._id,
        authorId: req.author._id,
        status: { $ne: "published" },
      },
      update,
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: "This post could not be updated. Reload and try again.",
      });
    }

    const message =
      statusResult.status === "pending"
        ? "Publication submitted for review successfully."
        : statusResult.status === "draft"
          ? "Publication saved as draft successfully."
          : "Publication updated successfully.";

    return res.status(200).json({
      success: true,
      message,
      post: serializePost(updated),
    });
  } catch (error) {
    return next(error);
  }
};

export const deleteAuthorPost = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    const { posts } = collections();
    const post = await posts.findOne({
      _id: new ObjectId(id),
      authorId: req.author._id,
    });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    if (post.status === "published") {
      return res.status(409).json({
        success: false,
        message: "Published publications cannot be deleted by authors.",
      });
    }

    await posts.deleteOne({ _id: post._id, authorId: req.author._id });

    return res.status(200).json({
      success: true,
      message: "Publication deleted successfully.",
    });
  } catch (error) {
    return next(error);
  }
};
